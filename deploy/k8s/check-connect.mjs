import assert from "node:assert/strict";
import { connectResources } from "./connect.mjs";

// Static checks of the HsuLab Connect manifests. No cluster access.
const image = `ghcr.io/ncku-hsulab/hsulab-connect@sha256:${"b".repeat(64)}`;
const ns = "hsulab-production";

assert.throws(() => connectResources({ ns, image: "ghcr.io/ncku-hsulab/hsulab-connect:latest", acmeEmail: "a@b.co" }));
assert.throws(() => connectResources({ ns, image, acmeEmail: "" }));

const { items, cluster } = connectResources({ ns, image, acmeEmail: "ops@example.org" });
const text = JSON.stringify({ items, cluster });
const byKind = (kind, name) => items.find((i) => i.kind === kind && i.metadata.name === name);

// No key material or inline values anywhere; Secrets are referenced by name only.
assert.ok(!items.some((i) => i.kind === "Secret"));
assert.ok(!/BEGIN [A-Z ]*PRIVATE KEY|stringData|"data":/.test(text));

// Namespaced items stay in the release namespace; only the PriorityClass is cluster-scoped.
for (const item of items) assert.equal(item.metadata.namespace, ns, item.metadata.name);
assert.deepEqual(cluster.map((i) => i.kind), ["PriorityClass"]);

// Every container image is the approved digest; the release never uses a mutable tag.
for (const item of items.filter((i) => i.kind === "Deployment")) {
  for (const c of item.spec.template.spec.containers) assert.equal(c.image, image);
  assert.equal(item.spec.template.spec.automountServiceAccountToken, false);
  for (const c of item.spec.template.spec.containers) {
    assert.equal(c.securityContext.runAsNonRoot, true, `${item.metadata.name}/${c.name}`);
    assert.equal(c.securityContext.allowPrivilegeEscalation, false);
    assert.deepEqual(c.securityContext.capabilities.drop, ["ALL"]);
  }
  assert.ok(!item.spec.template.spec.volumes?.some((v) => v.hostPath), "no hostPath");
}

// Relay: exactly one replica, replaced in place, UDP and TCP 443 on the VIP.
const relay = byKind("Deployment", "connect-relay");
assert.equal(relay.spec.replicas, 1);
assert.equal(relay.spec.strategy.type, "Recreate");
assert.deepEqual(relay.spec.template.spec.containers[0].securityContext.capabilities.add, ["NET_BIND_SERVICE"]);

const quic = byKind("Service", "connect-relay-quic");
assert.equal(quic.spec.type, "LoadBalancer");
assert.deepEqual(quic.spec.ports.map((p) => [p.protocol, p.port]), [["UDP", 443]]);
assert.equal(quic.metadata.annotations["kube-vip.io/loadbalancerIPs"], "10.70.50.102");
assert.equal(quic.spec.externalTrafficPolicy, "Local");

// Public routes: HTTP API and SNI passthrough both enter only through apps-wan.
const api = byKind("IngressRoute", "connect-api");
assert.deepEqual(api.spec.entryPoints, ["apps-wan"]);
assert.match(api.spec.routes[0].match, /Host\(`connect\.hsulab\.net`\)/);
assert.equal(api.spec.tls.certResolver, "letsencrypt");
const passthrough = byKind("IngressRouteTCP", "connect-relay-tls");
assert.deepEqual(passthrough.spec.entryPoints, ["apps-wan"]);
assert.match(passthrough.spec.routes[0].match, /HostSNI\(`relay\.hsulab\.net`\)/);
assert.equal(passthrough.spec.tls.passthrough, true);

// Public certificate: DNS-01 through cert-manager, for the relay name only.
const relayCert = byKind("Certificate", "connect-relay-public");
assert.deepEqual(relayCert.spec.dnsNames, ["relay.hsulab.net"]);
assert.equal(relayCert.spec.issuerRef.name, "connect-letsencrypt-dns01");
assert.ok(byKind("Issuer", "connect-letsencrypt-dns01").spec.acme.solvers[0].dns01.cloudflare);

// Migration is never run by serving pods.
const apiEnv = byKind("Deployment", "connect-api").spec.template.spec.containers[0].env;
assert.equal(apiEnv.find((e) => e.name === "CONNECT_MIGRATE").value, "false");
assert.equal(apiEnv.find((e) => e.name === "CONNECT_SSH_CA_CREATE").value, "false");
assert.equal(apiEnv.find((e) => e.name === "CONNECT_TRUSTED_PROXY_CIDRS").value, "10.42.0.0/16");

// Relay egress is never open to the internet; only the connect-api feed.
const relayEgress = byKind("NetworkPolicy", "connect-relay-egress").spec.egress;
assert.ok(!JSON.stringify(relayEgress).includes("0.0.0.0/0"));

// Postgres is reachable only from connect-api and the migration Job, in addition to the portal policies.
const pgPolicy = byKind("NetworkPolicy", "portal-postgres-connect");
assert.deepEqual(
  pgPolicy.spec.ingress[0].from.map((f) => f.podSelector.matchLabels.app).sort(),
  ["connect-api", "connect-migration"],
);

console.log(`check-connect: ${items.length} namespaced and ${cluster.length} cluster-scoped resources OK`);
