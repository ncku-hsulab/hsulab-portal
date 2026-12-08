import assert from "node:assert/strict";
import { connectResources } from "./connect.mjs";

// Static checks of the HsuLab Connect manifests. No cluster access.
const image = `ghcr.io/ncku-hsulab/hsulab-connect@sha256:${"b".repeat(64)}`;
const ns = "hsulab-production";
const vip = "10.70.50.102";

assert.throws(() => connectResources({ ns, image: "ghcr.io/ncku-hsulab/hsulab-connect:latest", acmeEmail: "a@b.co" }));
assert.throws(() => connectResources({ ns, image, acmeEmail: "" }));

const { items } = connectResources({ ns, image, acmeEmail: "ops@example.org" });
const text = JSON.stringify(items);
const byKind = (kind, name) => {
  const found = items.find((i) => i.kind === kind && i.metadata.name === name);
  assert.ok(found, `${kind}/${name} missing`);
  return found;
};

// No key material or inline values anywhere; Secrets are referenced by name only.
assert.ok(!items.some((i) => i.kind === "Secret"));
assert.ok(!/BEGIN [A-Z ]*PRIVATE KEY|stringData|"data":/.test(text));
assert.ok(!/PriorityClass|priorityClassName/.test(text), "no PriorityClass (default priority, like portal/web)");

// Namespaced resources stay in the release namespace.
for (const item of items) assert.equal(item.metadata.namespace, ns, item.metadata.name);

// Every container runs the approved digest, non-root, with no service-account token or hostPath.
for (const item of items.filter((i) => i.kind === "Deployment")) {
  for (const c of item.spec.template.spec.containers) {
    assert.equal(c.image, image);
    assert.equal(c.securityContext.runAsNonRoot, true, `${item.metadata.name}/${c.name}`);
    assert.equal(c.securityContext.allowPrivilegeEscalation, false);
    assert.deepEqual(c.securityContext.capabilities.drop, ["ALL"]);
  }
  assert.equal(item.spec.template.spec.automountServiceAccountToken, false);
  assert.ok(!item.spec.template.spec.volumes?.some((v) => v.hostPath), "no hostPath");
}

// Relay: one replica, replaced in place, UDP VIP advertised by kube-vip-public (write limited to this Service).
const relay = byKind("Deployment", "connect-relay");
assert.equal(relay.spec.replicas, 1);
assert.equal(relay.spec.strategy.type, "Recreate");
assert.deepEqual(relay.spec.template.spec.containers[0].securityContext.capabilities.add, ["NET_BIND_SERVICE"]);

const udp = byKind("Service", "connect-relay-udp");
assert.equal(udp.spec.type, "LoadBalancer");
assert.equal(udp.spec.loadBalancerClass, "kube-vip.io/kube-vip-class");
assert.deepEqual(udp.spec.externalIPs, [vip]);
assert.deepEqual(udp.spec.ports.map((p) => [p.protocol, p.port]), [["UDP", 443]]);
assert.equal(udp.metadata.annotations["kube-vip.io/loadbalancerIPs"], vip);
assert.equal(udp.spec.externalTrafficPolicy, "Local");

// Relay PROXY trust is the cluster pod CIDR only; a /0 would be refused by the server.
const relayEnv = (byKind("Deployment", "connect-relay").spec.template.spec.containers[0].env);
const relayValue = (name) => relayEnv.find((e) => e.name === name)?.value;
assert.equal(relayValue("HSULAB_RELAY_PROXY_TRUSTED_CIDRS"), "10.42.0.0/16");

// Every env name must be one the server reads (PROTOCOL.md 7.1 and the config loaders); stale
// names fail here instead of being silently ignored in production.
const knownApi = new Set([
  "CONNECT_LOG_LEVEL", "CONNECT_LISTEN_ADDR", "CONNECT_INTERNAL_LISTEN_ADDR", "CONNECT_INTERNAL_TLS_CERT",
  "CONNECT_INTERNAL_TLS_KEY", "CONNECT_INTERNAL_CLIENT_CA", "CONNECT_RELAY_INTERNAL_URL", "CONNECT_RELAY_CLIENT_CERT",
  "CONNECT_RELAY_CLIENT_KEY", "CONNECT_RELAY_CA", "CONNECT_PORTAL_ORIGIN", "CONNECT_TOKEN_ISSUER", "CONNECT_AUDIENCE",
  "CONNECT_PUBLIC_API_BASE", "CONNECT_TRUSTED_PROXY_CIDRS", "CONNECT_MIGRATE", "CONNECT_SSH_CA_CREATE", "CONNECT_CHAIN_RESET_NOTIFY", "CONNECT_AUTHORITY_NOTIFY",
  "CONNECT_DATABASE_URL", "HSULAB_PORTAL_BRIDGE_TOKEN", "CONNECT_ACTION_TOKEN_KEY", "CONNECT_SSH_CA_SEAL_KEY",
  "HSULAB_PORTAL_BRIDGE_URL", "CONNECT_METRICS_ADDR",
]);
const knownRelay = new Set([
  "HSULAB_RELAY_LOG_LEVEL", "HSULAB_RELAY_QUIC_ADDR", "HSULAB_RELAY_TLS_ADDR", "HSULAB_RELAY_TRAEFIK_ADDR",
  "HSULAB_RELAY_INTERNAL_ADDR", "HSULAB_RELAY_METRICS_ADDR", "HSULAB_RELAY_CERT_FILE", "HSULAB_RELAY_KEY_FILE",
  "HSULAB_RELAY_INTERNAL_CERT_FILE", "HSULAB_RELAY_INTERNAL_KEY_FILE", "HSULAB_RELAY_INTERNAL_CLIENT_CA_FILE",
  "HSULAB_RELAY_FEED_URL", "HSULAB_RELAY_FEED_CA_FILE", "HSULAB_RELAY_FEED_CERT_FILE", "HSULAB_RELAY_FEED_KEY_FILE",
  "HSULAB_RELAY_PROXY_TRUSTED_CIDRS", "HSULAB_RELAY_BROWSER_ADDR", "HSULAB_RELAY_BROWSER_ORIGINS",
]);
for (const env of byKind("Deployment", "connect-api").spec.template.spec.containers[0].env)
  assert.ok(knownApi.has(env.name), `unknown api env ${env.name}`);
for (const env of relayEnv) assert.ok(knownRelay.has(env.name), `unknown relay env ${env.name}`);

// Bridge URL: in-cluster HTTP is allowed only for .svc names (server rule); JWT stays public.
assert.match(
  byKind("Deployment", "connect-api").spec.template.spec.containers[0].env.find((e) => e.name === "HSULAB_PORTAL_BRIDGE_URL").value,
  /^http:\/\/[a-z0-9-]+\.hsulab-production\.svc\.cluster\.local:3001$/,
);

// Nothing still refers to the retired second kube-vip.
assert.ok(!/kube-vip-connect|connect-relay-vip/.test(text), "stale kube-vip-connect reference");

// Gateway route listener: ClusterIP only, and only kube-system Traefik may reach it.
const traefikSvc = byKind("Service", "connect-relay-traefik");
assert.equal(traefikSvc.spec.type, "ClusterIP");
assert.deepEqual(traefikSvc.spec.ports.map((p) => p.port), [8080]);
const relayIngress = byKind("NetworkPolicy", "connect-relay-ingress").spec.ingress;
const to8080 = relayIngress.filter((r) => r.ports.some((p) => p.port === 8080));
assert.equal(to8080.length, 1);
assert.equal(to8080[0].from[0].namespaceSelector.matchLabels["kubernetes.io/metadata.name"], "kube-system");

// Web terminal WebSocket (PROTOCOL.md 12.8): ClusterIP, apps-wan Traefik only, Portal origin only.
const browserSvc = byKind("Service", "connect-relay-browser");
assert.equal(browserSvc.spec.type, "ClusterIP");
assert.deepEqual(browserSvc.spec.ports.map((p) => p.port), [8090]);
const to8090 = relayIngress.filter((r) => r.ports.some((p) => p.port === 8090));
assert.equal(to8090.length, 1);
assert.equal(to8090[0].from[0].namespaceSelector.matchLabels["kubernetes.io/metadata.name"], "kube-system");
assert.equal(relayEnv.find((e) => e.name === "HSULAB_RELAY_BROWSER_ORIGINS").value, "https://portal.hsulab.net");
const browserRoute = byKind("IngressRoute", "connect-api").spec.routes.find((r) => r.match.includes("/v1/browser"));
assert.equal(browserRoute.match, "Host(`connect.hsulab.net`) && Path(`/v1/browser`)");
assert.deepEqual(browserRoute.services, [{ name: "connect-relay-browser", port: 8090 }]);

// Public routes: HTTP API and SNI passthrough both enter only through apps-wan.
const api = byKind("IngressRoute", "connect-api");
assert.deepEqual(api.spec.entryPoints, ["apps-wan"]);
assert.match(api.spec.routes[0].match, /Host\(`connect\.hsulab\.net`\)/);
assert.equal(api.spec.tls.certResolver, "letsencrypt");
const passthrough = byKind("IngressRouteTCP", "connect-relay-tls");
assert.deepEqual(passthrough.spec.entryPoints, ["apps-wan"]);
assert.match(passthrough.spec.routes[0].match, /HostSNI\(`relay\.hsulab\.net`\)/);
assert.equal(passthrough.spec.tls.passthrough, true);
assert.deepEqual(passthrough.spec.routes[0].services[0].proxyProtocol, { version: 2 });

// Public certificate: DNS-01 through a namespaced Issuer, for the relay name only.
const relayCert = byKind("Certificate", "connect-relay-public");
assert.deepEqual(relayCert.spec.dnsNames, ["relay.hsulab.net"]);
assert.equal(relayCert.spec.issuerRef.name, "connect-letsencrypt-dns01");
assert.equal(byKind("Issuer", "connect-letsencrypt-dns01").spec.acme.solvers[0].dns01.cloudflare.apiTokenSecretRef.name, "connect-cloudflare-dns");

// Bridge: in-cluster Portal API only, JWT issuer and audience stay on public origins.
const apiEnv = byKind("Deployment", "connect-api").spec.template.spec.containers[0].env;
const value = (name) => apiEnv.find((e) => e.name === name)?.value;
assert.equal(value("CONNECT_MIGRATE"), "false");
assert.equal(value("CONNECT_SSH_CA_CREATE"), "false");
assert.equal(value("CONNECT_TRUSTED_PROXY_CIDRS"), "10.42.0.0/16");
assert.equal(value("CONNECT_TOKEN_ISSUER"), "https://portal.hsulab.net");
assert.equal(value("HSULAB_PORTAL_BRIDGE_URL"), "http://portal-api.hsulab-production.svc.cluster.local:3001");
assert.ok(apiEnv.find((e) => e.name === "HSULAB_PORTAL_BRIDGE_TOKEN").valueFrom.secretKeyRef.name === "connect-portal-bridge");
const portalApi = byKind("NetworkPolicy", "portal-api-connect").spec;
assert.equal(portalApi.podSelector.matchLabels.app, "portal");
assert.deepEqual(portalApi.ingress[0].from[0].podSelector.matchLabels, { app: "connect-api" });

// Relay egress is never open to the internet; only the connect-api feed.
assert.ok(!JSON.stringify(byKind("NetworkPolicy", "connect-relay-egress").spec.egress).includes("0.0.0.0/0"));

// Postgres is reachable only from connect-api and the migration Job.
const pgPolicy = byKind("NetworkPolicy", "portal-postgres-connect");
assert.deepEqual(pgPolicy.spec.ingress[0].from.map((f) => f.podSelector.matchLabels.app).sort(), ["connect-api", "connect-migration"]);

// Relay probes: HTTP /healthz on the named metrics port, never a tcpSocket on 443 (that connect has no
// PROXY header and is counted as a handshake failure). Periods and thresholds are unchanged.
const relayContainer = relay.spec.template.spec.containers[0];
assert.deepEqual(relayContainer.ports.find((p) => p.name === "metrics"), { name: "metrics", containerPort: 9100, protocol: "TCP" });
assert.deepEqual(relayContainer.readinessProbe, { httpGet: { path: "/healthz", port: "metrics" }, periodSeconds: 10 });
assert.deepEqual(relayContainer.livenessProbe, { httpGet: { path: "/healthz", port: "metrics" }, periodSeconds: 20, failureThreshold: 6 });
assert.ok(!JSON.stringify(relayContainer).includes('"tcpSocket"'), "relay probes must not use tcpSocket");
// The metrics port stays reachable from Prometheus only; no pod-wide or public rule opens 9100.
const relay9100 = relayIngress.filter((r) => r.ports.some((p) => p.port === 9100));
assert.equal(relay9100.length, 1);
assert.equal(relay9100[0].from.length, 1);
assert.equal(relay9100[0].from[0].namespaceSelector.matchLabels["kubernetes.io/metadata.name"], "monitoring");
assert.equal(relay9100[0].from[0].podSelector.matchLabels["app.kubernetes.io/name"], "prometheus");

console.log(`check-connect: ${items.length} namespaced resources OK`);
