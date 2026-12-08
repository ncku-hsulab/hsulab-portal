import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createLocalJWKSet, jwtVerify } from "jose";
import { PolicyTable } from "../src/features/app-routes/access-policy.ts";
import {
  AccessIndex,
  checkAccess,
  digestHex,
  TokenLimiter,
  type AccessState,
} from "../src/features/app-routes/gateway-access.ts";
import { acceptConfig, identitySigner } from "../src/features/app-routes/gateway-agent.ts";
import {
  configIssues,
  legacyConfig,
  parseGatewayConfig,
  type GatewayConfig,
} from "../src/features/app-routes/gateway-config.ts";
import {
  generateIdentityKey,
  sealIdentityKey,
} from "../src/features/app-routes/gateway-identity.ts";
import { renderTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import { routeHost } from "../src/features/app-routes/suffixes.ts";
import {
  checkHostDns,
  customHostProblem,
  labHost,
  type HostLookup,
} from "../src/features/app-routes/custom-hosts.ts";
import { readConfig } from "../src/lib/config.ts";
import { env, harness, input, publicKey, renderOptions } from "./app-route-harness.ts";

const DOCS = "docs.hsulab.test";
const EXTERNAL = "wiki.example.org";
const PUBLIC_IP = "140.116.1.2";
/** WAN on, the public address, and `hsulab.test` as the lab's own domain. */
const wan = {
  GATEWAY_WAN_ENABLED: "true",
  GATEWAY_WAN_ADDRESS: PUBLIC_IP,
  APP_ROUTE_LAB_DOMAINS: "hsulab.test",
};
/** Public DNS where these names point at the public address. */
const pointed =
  (...hosts: string[]): HostLookup =>
  async (host) => ({ a: hosts.includes(host) ? [PUBLIC_IP] : [], aaaa: [] });

test("the lab's domains are read when Portal starts", () => {
  assert.deepEqual(readConfig(env).APP_ROUTE_LAB_DOMAINS, ["hsulab.net"]);
  assert.deepEqual(
    readConfig({ ...env, APP_ROUTE_LAB_DOMAINS: " HsuLab.test , lab.example " })
      .APP_ROUTE_LAB_DOMAINS,
    ["hsulab.test", "lab.example"],
  );
  for (const domains of ["*.hsulab.test", "hsulab.test/x", "localhost"])
    assert.throws(() => readConfig({ ...env, APP_ROUTE_LAB_DOMAINS: domains }), domains);
});

test("a custom domain is any name outside the suffixes and the platform's own hosts", () => {
  const context = {
    suffixes: ["apps.hsulab.test", "int.hsulab.test"],
    reserved: ["portal.hsulab.test", "hsulab.test"],
  };
  for (const host of [EXTERNAL, DOCS, "a.b.example.co.uk", "xn--bcher-kva.example"])
    assert.equal(customHostProblem(host, context), null, host);
  for (const host of [
    "140.116.1.2",
    "::1",
    "localhost",
    "*.example.org",
    "a/b.example.org",
    "-a.example.org",
  ])
    assert.equal(customHostProblem(host, context), "custom_host_invalid", host);
  for (const host of [
    "apps.hsulab.test",
    "x.apps.hsulab.test",
    "docs.int.hsulab.test",
    "portal.hsulab.test",
    "hsulab.test",
  ])
    assert.equal(customHostProblem(host, context), "custom_host_reserved", host);
  assert.equal(labHost(DOCS, ["hsulab.test"]), true);
  assert.equal(labHost("a.b.hsulab.test", ["hsulab.test"]), true);
  assert.equal(labHost("nothsulab.test", ["hsulab.test"]), false);
  assert.equal(labHost(null, ["hsulab.test"]), false);
});

test("a route's host is its custom host when it has one", () => {
  const suffixes = {
    wan: "apps.hsulab.test",
    internal: "int.hsulab.test",
    infra: "infra.hsulab.test",
  };
  const route = {
    hostnameLabel: "docs",
    ingress: "WAN" as const,
    zone: "LAB" as const,
    namespace: "",
  };
  assert.equal(routeHost(suffixes, { ...route, customHost: null }), "docs.apps.hsulab.test");
  assert.equal(routeHost(suffixes, { ...route, customHost: DOCS }), DOCS);
  // Zones: infrastructure, and a member's own services under their username.
  const zoned = (zone: "INFRA" | "MEMBER", ingress: "WAN" | "INTERNAL") =>
    routeHost(suffixes, { ...route, customHost: null, zone, ingress, namespace: "shixuan" });
  assert.equal(zoned("INFRA", "WAN"), "docs.infra.hsulab.test");
  assert.equal(zoned("MEMBER", "WAN"), "docs.shixuan.apps.hsulab.test");
  assert.equal(zoned("MEMBER", "INTERNAL"), "docs.shixuan.int.hsulab.test");
});

test("the DNS check accepts exactly one A record with the public address", async () => {
  const records =
    (a: string[], aaaa: string[] = []): HostLookup =>
    async () => ({ a, aaaa });
  assert.deepEqual(await checkHostDns(EXTERNAL, PUBLIC_IP, records([PUBLIC_IP])), {
    ok: true,
    host: EXTERNAL,
    expected: PUBLIC_IP,
    found: [PUBLIC_IP],
  });
  // Proxied by Cloudflare: its addresses, flagged so the person turns the proxy off.
  assert.deepEqual(await checkHostDns(EXTERNAL, PUBLIC_IP, records(["104.21.3.4", "172.67.1.2"])), {
    ok: false,
    host: EXTERNAL,
    expected: PUBLIC_IP,
    found: ["104.21.3.4", "172.67.1.2"],
    reason: "mismatch",
    proxied: true,
  });
  const other = await checkHostDns(EXTERNAL, PUBLIC_IP, records([PUBLIC_IP, "198.51.100.7"]));
  assert.equal(other.ok, false, "a second address sends some visitors elsewhere");
  assert.equal(!other.ok && other.proxied, false);
  const v6 = await checkHostDns(EXTERNAL, PUBLIC_IP, records([PUBLIC_IP], ["2001:db8::1"]));
  assert.deepEqual(!v6.ok && v6.found, [PUBLIC_IP, "2001:db8::1"], "an AAAA record goes elsewhere");
  const missing = await checkHostDns(EXTERNAL, PUBLIC_IP, records([]));
  assert.equal(!missing.ok && missing.reason, "missing");
  const down = await checkHostDns(EXTERNAL, PUBLIC_IP, async () => {
    throw new Error("timeout");
  });
  assert.equal(!down.ok && down.reason, "unreachable");
});

test("an administrator gives a route a lab domain; it is signed and routed with its own certificate", async () => {
  const h = harness(wan, "admin", pointed(DOCS));
  const overview = await (await h.call()).json();
  assert.deepEqual(overview.labDomains, ["hsulab.test"]);
  assert.equal(overview.labDomainsAllowed, true);
  assert.equal(overview.wanAddress, PUBLIC_IP);

  const created = await h.call("", {
    ...input,
    hostnameLabel: "docs",
    customHost: "Docs.HsuLab.test.",
    zone: "LAB",
  });
  assert.equal(created.status, 200);
  const route = await created.json();
  assert.equal(route.hostname, DOCS, "stored lowercase, without the trailing dot");
  assert.equal(route.customHost, DOCS);

  const accepted = acceptConfig(h.published()!, null, publicKey, undefined, true);
  assert.ok("config" in accepted);
  assert.deepEqual(accepted.quarantined, []);
  assert.deepEqual(accepted.config.customHosts, [DOCS]);
  assert.equal(accepted.config.routes[0]!.host, DOCS);
  // Format 1 cannot say it, so an agent of that format never serves it under another name.
  assert.equal(legacyConfig(accepted.config), null);

  type Router = {
    rule: string;
    entryPoints: string[];
    tls: { certResolver: string; domains: { main: string }[] };
  };
  const routersOf = (options: Parameters<typeof renderTraefik>[1]) =>
    Object.values(
      renderTraefik(routingProjection(accepted.config), options).http.routers,
    ) as Router[];
  const split = {
    ...renderOptions,
    httpCertResolver: "letsencrypt-http",
    dnsCertDomains: ["hsulab.test"],
  };
  for (const router of routersOf(split)) {
    assert.match(router.rule, /^Host\(`docs\.hsulab\.test`\)/);
    assert.deepEqual(router.entryPoints, ["apps-wan"]);
    // In our DNS zone: the DNS-01 resolver, as before.
    assert.deepEqual(router.tls, { certResolver: "letsencrypt", domains: [{ main: DOCS }] });
  }
  assert.equal(routersOf(renderOptions).length, 2);

  // Back to `<label>.<suffix>`: the field leaves the signed configuration with the route.
  const cleared = await h.call(`/${route.id}`, { expectedRevision: 1, customHost: null }, "PATCH");
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).hostname, "docs.apps.hsulab.test");
  const after = parseGatewayConfig(JSON.parse(h.published()!.body));
  assert.equal(after.customHosts, undefined);
  assert.equal(after.routes[0]!.host, "docs.apps.hsulab.test");
});

test("any member sets an outside domain on a route they manage; it gets an HTTP-01 certificate", async () => {
  const h = harness(wan, "member", pointed(EXTERNAL));
  const created = await h.call("", { ...input, customHost: EXTERNAL });
  assert.equal(created.status, 200);
  const route = await created.json();
  assert.equal(route.hostname, EXTERNAL);
  const accepted = acceptConfig(h.published()!, null, publicKey, undefined, true);
  assert.ok("config" in accepted);
  const routers = Object.values(
    renderTraefik(routingProjection(accepted.config), {
      ...renderOptions,
      httpCertResolver: "letsencrypt-http",
      dnsCertDomains: ["hsulab.test"],
    }).http.routers,
  ) as { tls: unknown }[];
  for (const router of routers)
    assert.deepEqual(router.tls, {
      certResolver: "letsencrypt-http",
      domains: [{ main: EXTERNAL }],
    });
  // The member moves it back again.
  const cleared = await h.call(`/${route.id}`, { expectedRevision: 1, customHost: null }, "PATCH");
  assert.equal(cleared.status, 200);
});

test("a domain whose DNS points elsewhere is refused with what it points to; nothing is signed", async () => {
  const h = harness(wan, "member", async () => ({ a: ["104.21.3.4"], aaaa: [] }));
  const refused = await h.call("", { ...input, customHost: EXTERNAL });
  assert.equal(refused.status, 422);
  assert.deepEqual(await refused.json(), {
    error: "custom_host_dns",
    host: EXTERNAL,
    expected: PUBLIC_IP,
    found: ["104.21.3.4"],
    reason: "mismatch",
    proxied: true,
  });
  assert.equal(h.published(), null);
  assert.equal(h.record(), null);

  // 重新檢查: the same answer from the check, which changes nothing.
  const check = await h.call("/custom-host-check", { host: EXTERNAL });
  assert.equal(check.status, 200);
  assert.deepEqual(await check.json(), {
    ok: false,
    host: EXTERNAL,
    expected: PUBLIC_IP,
    found: ["104.21.3.4"],
    reason: "mismatch",
    proxied: true,
  });
  const fixed = harness(wan, "member", pointed(EXTERNAL));
  assert.deepEqual(await (await fixed.call("/custom-host-check", { host: EXTERNAL })).json(), {
    ok: true,
    host: EXTERNAL,
    expected: PUBLIC_IP,
    found: [PUBLIC_IP],
    reason: null,
    proxied: false,
  });
});

test("reserved hosts, IP addresses and internal routes cannot have a custom domain", async () => {
  const h = harness({ ...wan, PUBLIC_ORIGIN: "https://portal.hsulab.test" }, "admin", async () => ({
    a: [PUBLIC_IP],
    aaaa: [],
  }));
  for (const [host, error] of [
    ["portal.hsulab.test", "custom_host_reserved"],
    ["hsulab.test", "custom_host_reserved"],
    ["x.apps.hsulab.test", "custom_host_reserved"],
    ["140.116.1.2", "custom_host_invalid"],
    ["not a host", "custom_host_invalid"],
  ]) {
    const refused = await h.call("", { ...input, customHost: host });
    assert.equal(refused.status, 400, host);
    assert.deepEqual(await refused.json(), { error }, host);
    const check = await h.call("/custom-host-check", { host });
    assert.deepEqual(await check.json(), { error }, host);
  }
  const internal = await h.call("", { ...input, ingress: "INTERNAL", customHost: EXTERNAL });
  assert.deepEqual(await internal.json(), { error: "custom_host_needs_wan" });
  assert.equal(h.published(), null);

  // Without the public address there is nothing to point a domain at.
  const none = harness({}, "admin", pointed(EXTERNAL));
  const off = await none.call("", { ...input, customHost: EXTERNAL });
  assert.deepEqual(await off.json(), { error: "custom_host_unavailable" });
});

test("a custom domain serves one route", async () => {
  const h = harness(wan, "admin", pointed(EXTERNAL));
  const first = await (await h.call("", { ...input, customHost: EXTERNAL })).json();
  const taken = await h.call("/custom-host-check", { host: "WIKI.example.org" });
  assert.equal(taken.status, 409);
  assert.deepEqual(await taken.json(), { error: "hostname_exists" });
  // Its own route may check it again.
  const own = await h.call("/custom-host-check", { host: EXTERNAL, routeId: first.id });
  assert.equal((await own.json()).ok, true);
  const second = await h.call("", { ...input, hostnameLabel: "other", customHost: EXTERNAL });
  assert.equal(second.status, 409);
  assert.deepEqual(await second.json(), { error: "hostname_exists" });
});

test("only administrators set, change or revert a lab-domain host", async () => {
  const member = harness(wan, "member", pointed(DOCS, EXTERNAL));
  assert.equal((await (await member.call()).json()).labDomainsAllowed, false);
  const denied = await member.call("", { ...input, customHost: DOCS });
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "custom_host_admin_only" });
  const check = await member.call("/custom-host-check", { host: DOCS });
  assert.equal(check.status, 403);

  // The member owns a route an administrator later moved to the lab domain.
  const owned = await member.call("", input);
  assert.equal(owned.status, 200);
  const { id } = await owned.json();
  member.actAs("admin");
  const moved = await member.call(`/${id}`, { expectedRevision: 1, customHost: DOCS }, "PATCH");
  assert.equal(moved.status, 200);
  member.actAs("member");

  for (const customHost of [null, EXTERNAL]) {
    const change = await member.call(`/${id}`, { expectedRevision: 2, customHost }, "PATCH");
    assert.equal(change.status, 403);
    assert.deepEqual(await change.json(), { error: "custom_host_admin_only" });
  }
  const revert = await member.call(`/${id}/revert`, { toRevision: 1, expectedRevision: 2 });
  assert.equal(revert.status, 403, "reverting past the change would change the host too");
  assert.deepEqual(await revert.json(), { error: "custom_host_admin_only" });

  // Other fields stay the owner's to change; the host stays where the administrator put it.
  const renamed = await member.call(`/${id}`, { expectedRevision: 2, name: "Docs" }, "PATCH");
  assert.equal(renamed.status, 200);
  const route = await renamed.json();
  assert.equal(route.hostname, DOCS);
  assert.equal(route.name, "Docs");
  assert.equal(member.record()?.customHost, DOCS);
});

test("both sides accept a custom host only from the signed list, never under a suffix", () => {
  const config = parseGatewayConfig({
    format: 2,
    version: 1,
    issuedAt: "2026-12-07T00:00:00.000Z",
    suffix: "apps.hsulab.test",
    customHosts: [DOCS],
    networks: ["10.71.0.0/16"],
    allowAnyUpstream: false,
    routes: [DOCS, "evil.hsulab.test"].map((host) => ({
      id: randomUUID(),
      host,
      ingress: "WAN",
      enabled: true,
      upstream: { kind: "address", scheme: "http", host: "10.71.0.5", port: 80, insecure: false },
      sourceAllowlist: [],
      tokenHeader: null,
      access: { mode: "SIGN_IN", members: true, externals: false },
      rules: [],
    })),
  });
  const issues = configIssues(config);
  assert.deepEqual(issues.global, []);
  assert.deepEqual(
    issues.routes.map((issue) => [issue.routeId, issue.code]),
    [[config.routes[1]!.id, "host_invalid"]],
  );
  assert.deepEqual(configIssues({ ...config, customHosts: ["x.apps.hsulab.test"] }).global, [
    "customHosts: invalid or under a route suffix",
  ]);
});

test("the signed identity on a custom host is for that host", async () => {
  const now = Date.now();
  const agentToken = "test-only-agent-token".padEnd(40, "x");
  const issuer = "https://portal.hsulab.test";
  const routeId = randomUUID();
  const userId = randomUUID();
  const key = generateIdentityKey();
  const config: GatewayConfig = {
    format: 2,
    version: 1,
    issuedAt: new Date(now).toISOString(),
    suffix: "apps.hsulab.test",
    customHosts: [DOCS],
    networks: ["10.70.0.0/16"],
    allowAnyUpstream: false,
    routes: [
      {
        id: routeId,
        host: DOCS,
        ingress: "WAN",
        enabled: true,
        access: { mode: "SIGN_IN", members: true, externals: false },
        sourceAllowlist: [],
        tokenHeader: null,
        upstream: {
          kind: "address",
          scheme: "http",
          host: "10.70.0.46",
          port: 80,
          insecure: false,
        },
        rules: [],
      },
    ],
  };
  const state: AccessState = {
    format: 2,
    guests: [],
    generation: 1,
    issuedAt: config.issuedAt,
    users: [
      { id: userId, username: "member", email: "m@hsulab.test", roles: ["member"], name: "M" },
    ],
    sessions: [
      {
        hash: digestHex("session"),
        route: routeId,
        kind: "member",
        principal: userId,
        expiresAt: now + 6e5,
      },
    ],
    routes: [{ id: routeId, roles: null }],
    tokens: [],
    identityKey: {
      kid: key.publicJwk.kid,
      sealed: sealIdentityKey(key.privateDer, key.publicJwk.kid, agentToken),
    },
  };
  const policy = new PolicyTable(config);
  const answer = checkAccess(
    policy,
    new AccessIndex(state),
    new TokenLimiter(),
    {
      routeId,
      routingHash: policy.routes.get(routeId)!.routingHash,
      method: "GET",
      proto: "https",
      host: DOCS,
      uri: "/",
      accept: "text/html",
      headers: (name) => (name === "cookie" ? "__Host-hsulab_gw=session" : undefined),
    },
    {
      portalOrigin: issuer,
      now,
      newState: () => "s".repeat(43),
      identity: identitySigner(state, agentToken, issuer),
    },
  );
  assert.equal(answer.status, 200);
  const jws = answer.headers["x-hsulab-identity"];
  assert.ok(jws);
  const jwks = createLocalJWKSet({ keys: [key.publicJwk] });
  const { payload } = await jwtVerify(jws, jwks, { issuer, audience: DOCS });
  assert.equal(payload.aud, DOCS);
  await assert.rejects(jwtVerify(jws, jwks, { issuer, audience: "docs.apps.hsulab.test" }), /aud/);
});

test("zones: members' routes live under their username; only administrators choose LAB or INFRA", async () => {
  const member = harness(wan, "member");
  const mine = await member.call("", input);
  assert.equal(mine.status, 200);
  const route = await mine.json();
  assert.equal(route.zone, "MEMBER");
  assert.equal(route.hostname, "example.admin-2.apps.hsulab.test");
  const overview = await (await member.call()).json();
  assert.equal(overview.namespace, "admin-2");
  assert.equal(overview.zonesAllowed, false);
  const lab = await harness(wan, "member").call("", { ...input, zone: "LAB" });
  assert.equal(lab.status, 403);
  assert.equal((await lab.json()).error, "zone_admin_only");

  // An administrator's route is their own too unless they pick LAB or INFRA; INFRA needs its
  // suffix and a sign-in.
  const admin = await (await harness(wan).call("", input)).json();
  assert.equal(admin.zone, "MEMBER");
  assert.match(admin.hostname, /^example\.[a-z0-9-]+\.apps\.hsulab\.test$/);
  const official = await harness(wan).call("", { ...input, zone: "LAB" });
  assert.equal((await official.json()).hostname, "example.apps.hsulab.test");
  const noInfra = await harness(wan).call("", { ...input, zone: "INFRA" });
  assert.equal((await noInfra.json()).error, "zone_unavailable");
  const infra = harness({ ...wan, APP_ROUTE_INFRA_SUFFIX: "infra.hsulab.test" });
  const open = await infra.call("", { ...input, zone: "INFRA" });
  assert.equal((await open.json()).error, "infra_needs_sign_in");
  const pve = await infra.call("", { ...input, zone: "INFRA", ingress: "INTERNAL", access: "SSO" });
  assert.equal(pve.status, 200);
  const served = await pve.json();
  assert.equal(served.hostname, "example.infra.hsulab.test");
  assert.equal(served.ingress, "WAN", "infrastructure is always on the public entrance");
  const accepted = acceptConfig(infra.published()!, null, publicKey, undefined, true);
  assert.ok("config" in accepted);
  assert.equal(accepted.config.infraSuffix, "infra.hsulab.test");
  assert.deepEqual(accepted.quarantined, []);
});
