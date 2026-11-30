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

// Relay: one replica, replaced in place, bound to the namespace-scoped VIP through kube-vip-connect.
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

// Gateway route listener: ClusterIP only, and only kube-system Traefik may reach it.
const traefikSvc = byKind("Service", "connect-relay-traefik");
assert.equal(traefikSvc.spec.type, "ClusterIP");
assert.deepEqual(traefikSvc.spec.ports.map((p) => p.port), [8080]);
const relayIngress = byKind("NetworkPolicy", "connect-relay-ingress").spec.ingress;
const to8080 = relayIngress.filter((r) => r.ports.some((p) => p.port === 8080));
assert.equal(to8080.length, 1);
assert.equal(to8080[0].from[0].namespaceSelector.matchLabels["kubernetes.io/metadata.name"], "kube-system");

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

console.log(`check-connect: ${items.length} namespaced resources OK`);
