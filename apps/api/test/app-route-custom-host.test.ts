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
import { customHostProblem, routeHost } from "../src/features/app-routes/suffixes.ts";
import { readConfig } from "../src/lib/config.ts";
import { env, harness, input, publicKey, renderOptions } from "./app-route-harness.ts";

const DOCS = "docs.hsulab.test";
const allowDocs = { APP_ROUTE_CUSTOM_HOSTS: ` ${DOCS.toUpperCase()} ` };

test("the custom-host list is checked when Portal starts", () => {
  assert.deepEqual(readConfig(env).APP_ROUTE_CUSTOM_HOSTS, []);
  assert.deepEqual(readConfig({ ...env, ...allowDocs }).APP_ROUTE_CUSTOM_HOSTS, [DOCS]);
  for (const hosts of [
    "x.apps.hsulab.test", // under the route suffix: that name belongs to <label> routes
    "apps.hsulab.test",
    "localhost",
    "docs.hsulab.test,docs.hsulab.test",
    "docs.hsulab.test/x",
    "*.hsulab.test",
  ])
    assert.throws(() => readConfig({ ...env, APP_ROUTE_CUSTOM_HOSTS: hosts }), hosts);
  // Never one of Portal's own hosts.
  assert.throws(() =>
    readConfig({
      ...env,
      PUBLIC_ORIGIN: "https://portal.hsulab.test",
      APP_ROUTE_CUSTOM_HOSTS: "portal.hsulab.test",
    }),
  );
  const { APP_ROUTE_SUFFIX: _suffix, ...withoutSuffix } = env;
  assert.throws(() => readConfig({ ...withoutSuffix, ...allowDocs }), /requires APP_ROUTE_SUFFIX/);
  assert.equal(
    customHostProblem("docs.int.hsulab.test", {
      suffixes: ["apps.hsulab.test", "int.hsulab.test"],
      reserved: [],
    }),
    "under_suffix",
  );
});

test("a route's host is its custom host when it has one", () => {
  const suffixes = { wan: "apps.hsulab.test", internal: "int.hsulab.test" };
  const route = { hostnameLabel: "docs", ingress: "WAN" as const };
  assert.equal(routeHost(suffixes, { ...route, customHost: null }), "docs.apps.hsulab.test");
  assert.equal(routeHost(suffixes, { ...route, customHost: DOCS }), DOCS);
  assert.equal(routeHost(suffixes, { ...route, ingress: "INTERNAL", customHost: DOCS }), DOCS);
});

test("an administrator sets an allowed custom host; it is signed, routed on apps-wan with its own certificate", async () => {
  const h = harness({ ...allowDocs, GATEWAY_WAN_ENABLED: "true" });
  const overview = await (await h.call()).json();
  assert.deepEqual(overview.customHosts, [DOCS], "administrators see the allowed hosts");

  const created = await h.call("", { ...input, hostnameLabel: "docs", customHost: DOCS });
  assert.equal(created.status, 200);
  const route = await created.json();
  assert.equal(route.hostname, DOCS);
  assert.equal(route.customHost, DOCS);
  assert.equal(route.ingress, "WAN");

  const accepted = acceptConfig(h.published()!, null, publicKey, undefined, true);
  assert.ok("config" in accepted);
  assert.deepEqual(accepted.quarantined, []);
  assert.deepEqual(accepted.config.customHosts, [DOCS]);
  assert.equal(accepted.config.routes[0]!.host, DOCS);
  // Format 1 cannot say it, so an agent of that format never serves it under another name.
  assert.equal(legacyConfig(accepted.config), null);

  const rendered = renderTraefik(routingProjection(accepted.config), renderOptions);
  const routers = Object.values(rendered.http.routers) as {
    rule: string;
    entryPoints: string[];
    tls: { certResolver: string; domains: { main: string }[] };
  }[];
  assert.equal(routers.length, 2);
  for (const router of routers) {
    assert.match(router.rule, /^Host\(`docs\.hsulab\.test`\)/);
    assert.deepEqual(router.entryPoints, ["apps-wan"]);
    assert.deepEqual(router.tls, {
      certResolver: "letsencrypt",
      domains: [{ main: DOCS }],
    });
  }

  // Back to `<label>.<suffix>`: the field leaves the signed configuration with the route.
  const cleared = await h.call(`/${route.id}`, { expectedRevision: 1, customHost: null }, "PATCH");
  assert.equal(cleared.status, 200);
  assert.equal((await cleared.json()).hostname, "docs.apps.hsulab.test");
  const after = parseGatewayConfig(JSON.parse(h.published()!.body));
  assert.equal(after.customHosts, undefined);
  assert.equal(after.routes[0]!.host, "docs.apps.hsulab.test");
});

test("a host not on the operator's list is refused and nothing is signed", async () => {
  const h = harness(allowDocs);
  const refused = await h.call("", { ...input, customHost: "other.hsulab.test" });
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), { error: "custom_host_not_allowed" });
  assert.equal(h.published(), null);

  const none = harness();
  const off = await none.call("", { ...input, customHost: DOCS });
  assert.deepEqual(await off.json(), { error: "custom_host_not_allowed" });
  assert.deepEqual((await (await none.call()).json()).customHosts, []);
});

test("only administrators set, change or revert a custom host", async () => {
  // A member never sees the list and cannot create a route with one.
  const member = harness(allowDocs, "member");
  assert.deepEqual((await (await member.call()).json()).customHosts, []);
  const denied = await member.call("", { ...input, customHost: DOCS });
  assert.equal(denied.status, 403);
  assert.deepEqual(await denied.json(), { error: "custom_host_admin_only" });

  // The member owns a route an administrator later moved to the custom host.
  const owned = await member.call("", input);
  assert.equal(owned.status, 200);
  const { id } = await owned.json();
  member.actAs("admin");
  const moved = await member.call(`/${id}`, { expectedRevision: 1, customHost: DOCS }, "PATCH");
  assert.equal(moved.status, 200);
  member.actAs("member");

  const change = await member.call(`/${id}`, { expectedRevision: 2, customHost: null }, "PATCH");
  assert.equal(change.status, 403);
  assert.deepEqual(await change.json(), { error: "custom_host_admin_only" });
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
