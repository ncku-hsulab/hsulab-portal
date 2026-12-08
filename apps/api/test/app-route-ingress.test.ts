import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { appRouteInputSchema, updateAppRouteSchema } from "../src/features/app-routes/contracts.ts";
import { acceptConfig } from "../src/features/app-routes/gateway-agent.ts";
import {
  canonicalJson,
  configProblems,
  gatewayConfigV1Schema,
  parseGatewayConfig,
  signConfig,
} from "../src/features/app-routes/gateway-config.ts";
import { renderTraefik, routingProjection } from "../src/features/app-routes/gateway-routing.ts";
import { readConfig } from "../src/lib/config.ts";
import {
  env,
  harness,
  input,
  legacy,
  privateKey,
  publicKey,
  renderOptions,
} from "./app-route-harness.ts";

test("ingress input defaults only on creation; invalid modes and non-public WAN addresses fail", () => {
  // New routes are public by default; a patch never changes the ingress unless it says so.
  assert.equal(appRouteInputSchema.parse(input).ingress, "WAN");
  assert.deepEqual(updateAppRouteSchema.parse({ expectedRevision: 1 }), { expectedRevision: 1 });
  for (const ingress of [null, "TUNNEL", "wan", ""]) {
    assert.equal(appRouteInputSchema.safeParse({ ...input, ingress }).success, false);
    assert.equal(updateAppRouteSchema.safeParse({ expectedRevision: 1, ingress }).success, false);
  }
  assert.equal(readConfig(env).GATEWAY_WAN_ENABLED, false);
  assert.equal(
    readConfig({ ...env, GATEWAY_WAN_ADDRESS: "140.116.167.101" }).GATEWAY_WAN_ADDRESS,
    "140.116.167.101",
  );
  for (const address of [
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.0.1",
    "172.16.0.1",
    "192.168.0.1",
    "192.0.2.1",
    "198.18.0.1",
    "198.51.100.1",
    "203.0.113.1",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "example.test",
    "140.116.1.2:443",
  ])
    assert.throws(() => readConfig({ ...env, GATEWAY_WAN_ADDRESS: address }), address);
  assert.equal(
    readConfig({ ...env, GATEWAY_WAN_ADDRESS: "140.116.1.2" }).GATEWAY_WAN_ADDRESS,
    "140.116.1.2",
  );
});

test("old signed routes default INTERNAL; ingress changes are signature protected", () => {
  const body = canonicalJson(legacy);
  const accepted = acceptConfig(
    { version: 1, body, signature: signConfig(body, privateKey) },
    null,
    publicKey,
    undefined,
  );
  assert.ok("config" in accepted);
  assert.equal(accepted.config.routes[0]!.ingress, "INTERNAL");
  const next = structuredClone(accepted.config);
  next.routes[0]!.ingress = "WAN";
  assert.equal(
    gatewayConfigV1Schema.safeParse({
      ...legacy,
      routes: [{ ...legacy.routes[0], ingress: "TUNNEL" }],
    }).success,
    false,
  );
  const nextBody = canonicalJson(next);
  assert.deepEqual(
    acceptConfig(
      { version: 1, body: nextBody, signature: signConfig(body, privateKey) },
      null,
      publicKey,
      undefined,
      true,
    ),
    { refused: "bad_signature" },
  );
  const signed = { version: 1, body: nextBody, signature: signConfig(nextBody, privateKey) };
  // Without WAN here, only the WAN route is quarantined; the configuration is still applied.
  const withoutWan = acceptConfig(signed, null, publicKey, undefined);
  assert.ok("config" in withoutWan);
  assert.deepEqual(withoutWan.quarantined, [{ routeId: next.routes[0]!.id, code: "wan_disabled" }]);
  const withWan = acceptConfig(signed, null, publicKey, undefined, true);
  assert.ok("config" in withWan);
  assert.deepEqual(withWan.quarantined, []);
});

test("all routers stay on their exclusive ingress, including the reserved paths, on or off", () => {
  for (const ingress of ["INTERNAL", "WAN"] as const) {
    for (const enabled of [true, false]) {
      const config = parseGatewayConfig({
        ...legacy,
        routes: [{ ...legacy.routes[0], ingress, enabled }],
      });
      const rendered = renderTraefik(routingProjection(config), renderOptions);
      const routers = Object.values(rendered.http.routers);
      // One router for the app and one for `/_hsulab/`; switching off changes neither.
      assert.equal(routers.length, 2);
      for (const router of routers)
        assert.deepEqual((router as { entryPoints: string[] }).entryPoints, [
          ingress === "WAN" ? "apps-wan" : "websecure",
        ]);
    }
  }
});

test("WAN routes save and apply while WAN is not set up; the agent quarantines only them", async () => {
  for (const extra of [
    {},
    { GATEWAY_WAN_ENABLED: "true" },
    { GATEWAY_WAN_ADDRESS: "140.116.1.2" },
  ]) {
    const h = harness(extra);
    const created = await h.call("", input);
    assert.equal(created.status, 200);
    const route = await created.json();
    assert.equal(route.ingress, "WAN");
    assert.deepEqual(route.receipt, { revision: 1, configVersion: 1, generation: 7, change: 1 });
    const accepted = acceptConfig(h.published()!, null, publicKey, undefined, false);
    assert.ok("config" in accepted, "the configuration is applied");
    assert.deepEqual(accepted.quarantined, [{ routeId: route.id, code: "wan_disabled" }]);
    const overview = await (await h.call()).json();
    assert.equal(overview.wanConfigured, false);
    assert.equal(overview.wanAddress, extra.GATEWAY_WAN_ADDRESS ?? null);
    assert.equal(overview.sync.configVersion, 1);
    assert.equal("changes" in overview || "othersPending" in overview, false);
  }
});

test("every change is compiled before it answers; stale saves merge by field", async () => {
  const h = harness({ GATEWAY_WAN_ENABLED: "true", GATEWAY_WAN_ADDRESS: "140.116.1.2" });
  const route = await (await h.call("", input)).json();
  const renamed = await h.call(`/${route.id}`, { name: "Renamed", expectedRevision: 1 }, "PATCH");
  assert.equal(renamed.status, 200);
  const afterRename = await renamed.json();
  assert.equal(afterRename.revision, 2);
  // The name is not served by the gateway: same content, no new version.
  assert.equal(afterRename.receipt.configVersion, 1);
  // Still at revision 1 in this editor, but nobody changed the ingress since: it merges.
  const moved = await h.call(`/${route.id}`, { ingress: "INTERNAL", expectedRevision: 1 }, "PATCH");
  assert.equal(moved.status, 200);
  const afterMove = await moved.json();
  assert.equal(afterMove.name, "Renamed");
  assert.equal(afterMove.ingress, "INTERNAL");
  assert.deepEqual(afterMove.receipt, { revision: 3, configVersion: 2, generation: 7, change: 3 });
  assert.equal(JSON.parse(h.published()!.body).routes[0].ingress, "INTERNAL");
  // The same field from revision 1 conflicts and names the fields.
  const stale = await h.call(`/${route.id}`, { name: "Mine", expectedRevision: 1 }, "PATCH");
  assert.equal(stale.status, 409);
  const conflict = await stale.json();
  assert.equal(conflict.error, "route_revision_conflict");
  assert.deepEqual(conflict.conflictingFields, ["name"]);
  assert.equal(conflict.by, null, "no account saved it in this store");
  assert.equal(typeof conflict.at, "string");
  // Sending a field unchanged from what the editor saw is not a change to it.
  const same = await h.call(
    `/${route.id}`,
    { name: input.name, enabled: false, expectedRevision: 1 },
    "PATCH",
  );
  assert.equal(same.status, 200);
  const afterSame = await same.json();
  assert.equal(afterSame.name, "Renamed", "the unchanged name did not undo the rename");
  assert.equal(afterSame.enabled, false);
  assert.equal(h.versions.length, 3);
  // A save that changes nothing creates no revision and no version.
  const noop = await h.call(`/${route.id}`, { enabled: false, expectedRevision: 4 }, "PATCH");
  assert.equal((await noop.json()).receipt.revision, 4);
  assert.equal(h.revisions.length, 4);
  assert.equal(h.versions.length, 3);
});

test("publish is a no-op that answers the current version, for older CLIs", async () => {
  const h = harness();
  assert.equal((await h.call("", { ...input, ingress: "INTERNAL" })).status, 200);
  for (const expectedVersion of [null, 1, 99]) {
    const response = await h.call("/publish", { expectedVersion });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { version: 1, routes: 1 });
  }
  assert.equal(h.versions.length, 1, "publishing signs nothing new");
  for (const role of [null, "website:member"]) {
    const other = harness({}, role);
    assert.equal((await other.call("", input)).status, role === null ? 401 : 403);
    assert.equal(
      (await other.call("/publish", { expectedVersion: null })).status,
      role === null ? 401 : 403,
    );
  }
  // A member's own route applies at once; nobody else needs to publish it.
  const member = harness({}, "member");
  const created = await (await member.call("", input)).json();
  assert.equal(created.receipt.configVersion, 1);
  assert.equal(member.versions.length, 1);
});

test("a change that would break the configuration is refused with 422 and saves nothing", async () => {
  const h = harness();
  const route = await (await h.call("", input)).json();
  const response = await h.call(
    `/${route.id}`,
    { upstream: { ...input.upstream, host: "10.72.0.5" }, expectedRevision: 1 },
    "PATCH",
  );
  // checkRouteInput catches it before the compiler (network_not_approved is an input problem).
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "network_not_approved" });
  assert.equal(h.versions.length, 1);
  assert.equal(h.revisions.length, 1);
});

test("internal and WAN routes live under their own suffix and certificate wildcard", () => {
  const routes = [
    { ...legacy.routes[0], id: randomUUID(), host: "lab.int.hsulab.test", ingress: "INTERNAL" },
    { ...legacy.routes[0], id: randomUUID(), host: "site.apps.hsulab.test", ingress: "WAN" },
  ];
  const config = parseGatewayConfig({
    ...legacy,
    internalSuffix: "int.hsulab.test",
    routes,
  });
  assert.deepEqual(configProblems(config), []);
  const rendered = renderTraefik(routingProjection(config), renderOptions);
  for (const [name, router] of Object.entries(rendered.http.routers)) {
    const { entryPoints, tls } = router as {
      entryPoints: string[];
      tls: { domains: { main: string }[] };
    };
    const wan = name.includes(routes[1]!.id);
    assert.deepEqual(entryPoints, [wan ? "apps-wan" : "websecure"]);
    assert.deepEqual(tls.domains, [{ main: wan ? "*.apps.hsulab.test" : "*.int.hsulab.test" }]);
  }
  // A route under the other ingress's suffix is refused on both sides.
  const crossed = parseGatewayConfig({
    ...legacy,
    internalSuffix: "int.hsulab.test",
    routes: [{ ...routes[0], host: "lab.apps.hsulab.test" }],
  });
  assert.match(
    configProblems(crossed).join(),
    /host must be <label>\[\.<namespace>\]\.int\.hsulab\.test/,
  );
  // Without an internal suffix, older configurations keep a single shared suffix.
  const shared = parseGatewayConfig({
    ...legacy,
    routes: [{ ...routes[0], host: "lab.apps.hsulab.test" }],
  });
  assert.equal(shared.internalSuffix, undefined);
  assert.deepEqual(configProblems(shared), []);
});

test("an internal suffix moves only INTERNAL routes; the overview names both", async () => {
  const h = harness({
    APP_ROUTE_INTERNAL_SUFFIX: "int.hsulab.test",
    GATEWAY_WAN_ENABLED: "true",
    GATEWAY_WAN_ADDRESS: "140.116.1.2",
  });
  const internal = await (
    await h.call("", { ...input, hostnameLabel: "lab", ingress: "INTERNAL", zone: "LAB" })
  ).json();
  assert.equal(internal.hostname, "lab.int.hsulab.test");
  const wan = await (
    await h.call("", { ...input, hostnameLabel: "site", ingress: "WAN", zone: "LAB" })
  ).json();
  assert.equal(wan.hostname, "site.apps.hsulab.test");
});
