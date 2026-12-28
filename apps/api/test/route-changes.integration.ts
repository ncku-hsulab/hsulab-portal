import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import {
  latestPublished,
  policyFromLegacy,
  type RouteInput,
} from "../src/features/app-routes/store.ts";
import { deleteExpiredLeases } from "../src/features/app-routes/leases.ts";
import { createRouteChanges } from "../src/features/app-routes/route-changes.ts";
import { gatewaySync } from "../src/features/app-routes/sync.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import type { GatewayRoute } from "../src/features/app-routes/gateway-config.ts";

/** The route's address upstream (these fixtures use address upstreams only). */
function addressOf(route: { upstream: GatewayRoute["upstream"] }) {
  if (route.upstream.kind !== "address") throw new Error("expected an address upstream");
  return route.upstream;
}

// The auto-apply write path against a real database: each change commits, then waits for the
// coalesced compile that contains it (a burst signs a few versions, none is lost, every receipt
// names a version that serves its change), stale saves merge by field or answer 409, revert is
// validated again, CLI saves are recorded, machine routes wait for their machine (D12).
// Run: node --env-file=.env.local apps/api/test/route-changes.integration.ts
// (an isolated, migrated database; ROUTE_CHANGES_TEST_DATABASE picks it)
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = `/${process.env.ROUTE_CHANGES_TEST_DATABASE ?? "portal_route_changes_test"}`;
assert.match(databaseUrl.pathname, /^\/portal_[a-z0-9_]+_test$/, "Only an isolated test database");
const keys = generateKeyPairSync("ed25519");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  APP_ROUTE_SUFFIX: "apps.hsulab.test",
  GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
    .export({ format: "der", type: "pkcs8" })
    .toString("base64"),
  GATEWAY_AGENT_TOKEN: "agent-".padEnd(40, "x"),
  GATEWAY_ALLOW_ANY_UPSTREAM: "false",
});
const db = createDb(databaseUrl.href);
assert.equal(await db.appRoute.count(), 0, "Route change checks need an empty database");
const grants = new Map<string, { sessionId: string; userId: string }>();
const app = createApp({
  db,
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
  accessTokens: async (token) => grants.get(token) ?? null,
});
// Show unexpected fixture failures in CI; expected 4xx responses still come from the routes.
app.onError((error) => {
  throw error;
});
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);
await db.role.upsert({
  where: { key: "admin" },
  create: { key: "admin", label: "admin" },
  update: {},
});
const admin = await db.user.create({
  data: {
    username: `changes-${suffix}`,
    email: `changes-${suffix}@hsulab.test`,
    displayName: "Route editor",
    status: "ACTIVE",
    emailVerifiedAt: new Date(),
    roles: { create: [{ role: { connect: { key: "admin" } } }] },
  },
});

try {
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId: admin.id,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  const cliToken = `cli-${randomUUID()}`;
  grants.set(cliToken, { sessionId: session.id, userId: admin.id });
  type Changed = {
    id: string;
    revision: number;
    name: string;
    enabled: boolean;
    upstream: { host: string; port: number };
    receipt: { revision: number; configVersion: number; generation: number };
  };
  const call = async (path: string, body?: unknown, method?: string, bearer = false) => {
    const response = await app.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        ...(bearer ? { authorization: `Bearer ${cliToken}` } : { cookie, origin }),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const ok = async (path: string, body?: unknown, method?: string, bearer = false) => {
    const answer = await call(path, body, method, bearer);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    return answer.body as unknown as Changed;
  };
  const patch = (id: string, body: Record<string, unknown>, bearer = false) =>
    call(`/admin/app-routes/${id}`, body, "PATCH", bearer);
  const served = async () => (await latestPublished(db))!.config;

  const lab = await ok("/admin/app-routes/networks", { cidr: "10.70.0.0/16", label: "lab" });
  const input = (label: string) => ({
    name: label,
    hostnameLabel: `${label}-${suffix}`,
    ingress: "INTERNAL",
    upstream: { scheme: "http", host: "10.70.20.5", port: 8080, insecure: false },
    enabled: true,
    access: "SSO",
    accessRoles: [],
    sourceAllowlist: [],
    listed: false,
    directoryRoles: [],
  });

  // Create: revision 1, answered once a signed version contains it.
  const route = await ok("/admin/app-routes", input("one"));
  assert.equal(route.receipt.revision, 1);
  assert.equal((await served()).routes[0]!.id, route.id);
  assert.equal(route.receipt.configVersion, (await latestPublished(db))!.version);
  assert.ok(route.receipt.generation >= 0);

  /** Whether signed version `version` serves route `id` as `check` expects. */
  const servedIn = async (version: number, id: string) => {
    const row = await db.gatewayConfigVersion.findUniqueOrThrow({ where: { version } });
    return (JSON.parse(row.body) as { routes: GatewayRoute[] }).routes.find(
      (item) => item.id === id,
    );
  };
  // Fifty changes at once (creates, then a rename of each): every one lands, the burst signs a
  // few versions instead of one each, and each receipt names a version that contains it.
  const versionsBefore = await db.gatewayConfigVersion.count();
  const burstStarted = performance.now();
  const many = await Promise.all(
    Array.from({ length: 50 }, (_, index) => ok("/admin/app-routes", input(`many${index}`))),
  );
  const burstMs = performance.now() - burstStarted;
  for (const item of many)
    assert.ok(await servedIn(item.receipt.configVersion, item.id), "its version serves it");
  const burstVersions = new Set(many.map((item) => item.receipt.configVersion)).size;
  assert.ok(burstVersions < 50, `coalesced: ${burstVersions} versions for 50 creates`);
  assert.equal(
    (await db.gatewayConfigVersion.count()) - versionsBefore,
    burstVersions,
    "no version without a change it answered",
  );
  assert.equal((await served()).routes.length, 51, "nothing was lost");
  const renamedAll = await Promise.all(
    many.map((item) =>
      ok(`/admin/app-routes/${item.id}`, { expectedRevision: 1, enabled: false }, "PATCH"),
    ),
  );
  for (const item of renamedAll)
    assert.equal(
      (await servedIn(item.receipt.configVersion, item.id))?.enabled,
      false,
      "its version has its own change",
    );
  assert.equal(
    await db.gatewayConfigChange.count({ where: { compiledAt: null } }),
    0,
    "every change was compiled",
  );
  process.stdout.write(
    `Burst: 50 creates in ${burstMs.toFixed(0)} ms, ${burstVersions} versions; 50 patches, ${new Set(renamedAll.map((item) => item.receipt.configVersion)).size} versions.\n`,
  );

  // Two editors on revision 1 at once, different fields: both apply (one merges).
  const [port, name] = await Promise.all([
    patch(route.id, { expectedRevision: 1, upstream: { ...input("x").upstream, port: 9000 } }),
    patch(route.id, { expectedRevision: 1, name: "Renamed" }),
  ]);
  assert.deepEqual([port.status, name.status], [200, 200]);
  const merged = await ok(`/admin/app-routes/${route.id}`, { expectedRevision: 3 }, "PATCH");
  assert.equal(merged.name, "Renamed");
  assert.equal(merged.upstream.port, 9000);
  assert.equal(merged.revision, 3);
  // Two editors on revision 3, same field: one wins, the other is told who.
  const race = await Promise.all([
    patch(route.id, { expectedRevision: 3, enabled: false }),
    patch(route.id, { expectedRevision: 3, enabled: false, name: "Mine" }),
  ]);
  const statuses = race.map((answer) => answer.status).sort();
  assert.ok(
    JSON.stringify(statuses) === "[200,200]" || JSON.stringify(statuses) === "[200,409]",
    JSON.stringify(race),
  );
  // Same value for `enabled` never conflicts; only `name` could.
  const lost = race.find((answer) => answer.status === 409);
  if (lost) {
    assert.deepEqual(lost.body.conflictingFields, ["name"]);
    assert.deepEqual(lost.body.by, { name: "Route editor" });
  }

  // CLI saves are recorded as such.
  const now = (await db.appRoute.findUniqueOrThrow({ where: { id: route.id } })).revision;
  const cli = await patch(route.id, { expectedRevision: now, enabled: true }, true);
  assert.equal(cli.status, 200);
  const cliRevision = await db.appRouteRevision.findUniqueOrThrow({
    where: { routeId_revision: { routeId: route.id, revision: now + 1 } },
  });
  assert.equal(cliRevision.source, "CLI");
  assert.deepEqual(cliRevision.changed, ["enabled"]);

  const personal = await ok("/admin/app-routes", input("personal"));
  const restrict = (userIds: string[]) =>
    patch(personal.id, {
      expectedRevision: 1,
      accessPolicy: {
        mode: "SIGN_IN",
        members: { enabled: true, rolesOnly: true, userIds },
        externals: { enabled: false },
      },
    });
  assert.equal((await restrict([randomUUID()])).status, 400);
  assert.equal((await restrict([admin.id, randomUUID()])).status, 400);
  const saved = await restrict([admin.id]);
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual(
    (await db.appRoute.findUniqueOrThrow({ where: { id: personal.id } })).memberIds,
    [admin.id],
  );
  await ok(`/admin/app-routes/${personal.id}/delete`, {});

  // Revert is validated again: the old upstream's network is gone by now.
  await ok("/admin/app-routes/networks", { cidr: "10.71.0.0/16", label: "other" });
  const current = (await db.appRoute.findUniqueOrThrow({ where: { id: route.id } })).revision;
  const moved = await patch(route.id, {
    expectedRevision: current,
    upstream: { ...input("x").upstream, host: "10.71.0.9" },
  });
  assert.equal(moved.status, 200);
  for (const item of many) await ok(`/admin/app-routes/${item.id}/delete`, {});
  assert.equal((await call(`/admin/app-routes/networks/${lab.id}/delete`, {})).status, 200);
  const back = await call(`/admin/app-routes/${route.id}/revert`, {
    toRevision: current,
    expectedRevision: current + 1,
  });
  assert.equal(back.status, 400);
  assert.deepEqual(back.body, { error: "network_not_approved" });
  assert.equal(addressOf((await served()).routes[0]!).host, "10.71.0.9", "nothing changed");
  const missing = await call(`/admin/app-routes/${route.id}/revert`, {
    toRevision: 999,
    expectedRevision: current + 1,
  });
  assert.equal(missing.status, 200, "a revision ahead of the route is a no-op");
  // A network in use can go: its routes are kept but left out of the configuration, and come
  // back once a network covers them again.
  const other = (await db.upstreamNetwork.findFirstOrThrow({ where: { cidr: "10.71.0.0/16" } })).id;
  assert.equal((await call(`/admin/app-routes/networks/${other}/delete`, {})).status, 200);
  assert.equal((await served()).routes.length, 0, "the route outside every network is left out");
  await ok("/admin/app-routes/networks", { cidr: "10.71.0.0/16", label: "other" });
  assert.equal(addressOf((await served()).routes[0]!).host, "10.71.0.9", "served again");

  // History pages newest first, with who saved it.
  const history = (await call(`/admin/app-routes/${route.id}/history`)).body as {
    revisions: { revision: number; actor: { name: string } | null; snapshot: unknown }[];
    nextCursor: number | null;
  };
  assert.equal(history.revisions[0]!.revision, current + 1);
  assert.deepEqual(history.revisions[0]!.actor, { id: admin.id, name: "Route editor" });
  assert.ok(history.revisions.every((item) => item.snapshot !== null));
  assert.equal(history.nextCursor, null);

  // ── Machine routes: format 2 upstream, P5 events (source MACHINE), lease safety ──
  {
    const machineId = randomUUID();
    // The default D12 policy: the service sets Connect sent (P5 machine.services_changed).
    const changes = createRouteChanges(db, config);
    const actor = { id: admin.id, source: "WEB" as const };
    const machineInput = (label: string, mode: "AUTO" | "DIRECT" | "TUNNEL"): RouteInput => ({
      name: label,
      hostnameLabel: `${label}-${suffix}`,
      ingress: "INTERNAL",
      upstream: null,
      machine: { machineId, service: "jupyter", mode },
      enabled: true,
      access: policyFromLegacy("SSO"),
      accessRoles: [],
      sourceAllowlist: [],
      listed: false,
      directoryRoles: [],
      category: "lab",
    });
    const signedRoute = async (id: string) =>
      (await served()).routes.find((item) => item.id === id)?.upstream;
    // Before Portal knows the machine: saved, waiting, never signed.
    const early = await changes.create(actor, machineInput("nb-early", "AUTO"));
    assert.ok(early.ok, JSON.stringify(early));
    assert.equal(early.wait, "service_not_public");
    assert.equal(early.route.machineClaimedBy, null, "an administrator attaches anywhere");
    assert.ok(await servedIn(early.receipt.configVersion!, route.id), "its receipt is a version");
    assert.equal(await signedRoute(early.route.id), undefined, "no traffic while it waits");
    const jupyter = (publicRoute: boolean) => [
      { name: "jupyter", publicRoute },
      { name: "ssh", publicRoute: false },
    ];
    // Known, but not public: still waiting (nothing changed for it).
    assert.equal(
      (
        (await changes.applyMachineServices(machineId, 1, jupyter(false))) as {
          routes: number;
        }
      ).routes,
      0,
    );
    assert.equal(await signedRoute(early.route.id), undefined);
    assert.deepEqual((await gatewaySync(db, [early.route.id])).notServed, [
      { routeId: early.route.id, code: "service_not_public" },
    ]);
    // The machine confirms: live by itself, in the version the event's compile signed.
    const confirmed = await changes.applyMachineServices(machineId, 2, jupyter(true));
    assert.ok(!("ignored" in confirmed) && confirmed.routes === 1);
    assert.equal((await signedRoute(early.route.id))?.kind, "machine", "pending → live");
    assert.ok(await servedIn(confirmed.configVersion!, early.route.id));
    const liveAudit = await db.auditEvent.findFirstOrThrow({
      where: { action: "app_route.machine_service", targetId: early.route.id },
      orderBy: { createdAt: "desc" },
    });
    assert.equal((liveAudit.detail as { live?: boolean }).live, true);
    assert.equal((await call(`/admin/app-routes/${early.route.id}/delete`, {})).status, 200);
    const created = await changes.create(actor, machineInput("nb", "AUTO"));
    assert.ok(created.ok);
    assert.equal(created.wait, null, "a confirmed service is live at once");
    assert.deepEqual(await signedRoute(created.route.id), {
      kind: "machine",
      machineId,
      service: "jupyter",
      mode: "auto",
    });
    const before = (await latestPublished(db))!.version;
    const moved = await changes.applyMachineEvents(machineId, [
      {
        type: "addresses_changed",
        services: [{ service: "jupyter", directCandidate: "10.71.20.9:8888" }],
      },
    ]);
    assert.equal(moved.routes, 1);
    assert.equal(moved.configVersion, before + 1, "a candidate is routing: a new version");
    assert.deepEqual(await signedRoute(created.route.id), {
      kind: "machine",
      machineId,
      service: "jupyter",
      mode: "auto",
      directCandidate: "10.71.20.9:8888",
    });
    // A second route on the same service starts with the candidate Connect already reported.
    const second = await changes.create(actor, machineInput("nb-direct", "DIRECT"));
    assert.ok(second.ok);
    assert.equal(second.route.machineDirectCandidate, "10.71.20.9:8888");
    // The network goes away: the candidate is no longer signed, the route stays (relay).
    const network = await db.upstreamNetwork.findFirstOrThrow({ where: { cidr: "10.71.0.0/16" } });
    await db.upstreamNetwork.update({ where: { id: network.id }, data: { cidr: "10.80.0.0/16" } });
    const renamed = await changes.patch(actor, created.route.id, created.route.revision, {
      name: "Notebook",
    });
    assert.ok(renamed.ok, JSON.stringify(renamed));
    assert.deepEqual(await signedRoute(created.route.id), {
      kind: "machine",
      machineId,
      service: "jupyter",
      mode: "auto",
    });
    await db.upstreamNetwork.update({ where: { id: network.id }, data: { cidr: "10.71.0.0/16" } });

    // Persistent machine routes never expire from a missed renew; TEMPORARY ones do.
    const longAgo = new Date(Date.now() - 86_400_000);
    await db.appRoute.update({
      where: { id: created.route.id },
      data: { leaseKind: "SERVICE", lastSeenAt: longAgo, leaseExpiresAt: null },
    });
    await db.appRoute.update({
      where: { id: second.route.id },
      data: { leaseKind: null, lastSeenAt: longAgo },
    });
    const temporary = await changes.create(actor, {
      ...machineInput("nb-temp", "TUNNEL"),
      lease: "temporary",
    });
    assert.ok(temporary.ok);
    await db.appRoute.update({
      where: { id: temporary.route.id },
      data: { leaseExpiresAt: longAgo },
    });
    assert.deepEqual(await deleteExpiredLeases(db, config), [temporary.route.id]);
    assert.equal(
      await db.appRoute.count({ where: { id: { in: [created.route.id, second.route.id] } } }),
      2,
      "persistent machine routes stay",
    );

    // machine.removed deletes through the normal path: audit with source MACHINE, compiled.
    // The flag turns false: kept, left out of the signed config, the sync status says why;
    // a stale set changes nothing; the flag back on restores it.
    const hidden = await changes.applyMachineServices(machineId, 3, jupyter(false));
    assert.ok(!("ignored" in hidden));
    assert.equal(hidden.routes, 2);
    assert.ok(hidden.configVersion !== null);
    assert.equal(await signedRoute(created.route.id), undefined);
    assert.equal(await db.appRoute.count({ where: { id: created.route.id } }), 1, "not deleted");
    const status = await gatewaySync(db, [created.route.id]);
    assert.deepEqual(status.notServed, [{ routeId: created.route.id, code: "service_not_public" }]);
    // Editing a hidden route still works (it is not refused for D12 when the target stays).
    const edited = await changes.patch(
      actor,
      created.route.id,
      renamed.ok ? renamed.route.revision : 0,
      {
        name: "Notebook 2",
      },
    );
    assert.ok(edited.ok, JSON.stringify(edited));
    assert.deepEqual(await changes.applyMachineServices(machineId, 2, jupyter(true)), {
      ignored: "stale",
    });
    assert.equal(await signedRoute(created.route.id), undefined, "the stale set was not written");
    const shown = await changes.applyMachineServices(machineId, 3, jupyter(true));
    assert.ok(!("ignored" in shown) && shown.routes === 2, "the same version again applies");
    assert.equal((await signedRoute(created.route.id))?.kind, "machine", "back on its own");
    assert.deepEqual((await gatewaySync(db, [created.route.id])).notServed, []);
    // A set without the service hides it the same way.
    await changes.applyMachineServices(machineId, 4, [{ name: "ssh", publicRoute: true }]);
    assert.equal(await signedRoute(created.route.id), undefined);
    assert.deepEqual(
      (await db.connectMachineService.findMany({ where: { machineId } })).map((row) => [
        row.service,
        row.publicRoute,
      ]),
      [["ssh", true]],
      "the set is replaced, not merged",
    );

    const removed = await changes.applyMachineEvents(machineId, [{ type: "machine_removed" }]);
    assert.equal(removed.routes, 2);
    assert.equal(await db.appRoute.count({ where: { machineId } }), 0);
    assert.ok(!(await served()).routes.some((item) => item.upstream.kind === "machine"));
    const audits = await db.auditEvent.findMany({
      where: { action: "app_route.delete", targetId: { in: [created.route.id, second.route.id] } },
    });
    assert.equal(audits.length, 2);
    assert.ok(audits.every((row) => (row.detail as { source?: string }).source === "MACHINE"));
    // A tombstone stays: a late set for the removed machine is stale and writes nothing.
    const tombstone = await db.connectMachinePolicy.findUniqueOrThrow({ where: { machineId } });
    assert.ok(tombstone.removedAt);
    assert.equal(tombstone.policyVersion, 4);
    assert.equal(await db.connectMachineService.count({ where: { machineId } }), 0);
    assert.deepEqual(await changes.applyMachineServices(machineId, 5, jupyter(true)), {
      ignored: "stale",
    });
    assert.equal(await db.connectMachineService.count({ where: { machineId } }), 0);

    // D12 owner rule: a member who is not the owner is refused at once (also while the service
    // is not public yet); the owner may attach.
    const ownerMachine = randomUUID();
    const member = await db.user.create({
      data: {
        username: `owner-${suffix}`,
        email: `owner-${suffix}@hsulab.test`,
        displayName: "Machine owner",
        status: "ACTIVE",
      },
    });
    const ownerInput = (label: string): RouteInput => ({
      ...machineInput(label, "TUNNEL"),
      machine: { machineId: ownerMachine, service: "jupyter", mode: "TUNNEL" },
    });
    const asMember = { id: member.id, source: "CLI" as const };
    // Unknown machine: a member's route waits for Connect to confirm the service and that this
    // member owns the machine.
    const claimed = await changes.create(asMember, ownerInput("own-early"));
    assert.ok(claimed.ok, JSON.stringify(claimed));
    assert.equal(claimed.route.machineClaimedBy, member.id);
    assert.equal(claimed.wait, "service_not_public");
    await changes.applyMachineServices(ownerMachine, 1, jupyter(true));
    assert.equal(await signedRoute(claimed.route.id), undefined, "public, owner unknown: waits");
    assert.deepEqual((await gatewaySync(db, [claimed.route.id])).notServed, [
      { routeId: claimed.route.id, code: "machine_owner_required" },
    ]);
    assert.deepEqual(await changes.create(asMember, ownerInput("own-a")), {
      ok: false,
      kind: "invalid",
      problem: "machine_owner_required",
    });
    await changes.applyMachineServices(ownerMachine, 2, jupyter(false), admin.id);
    assert.deepEqual(
      await changes.create(asMember, ownerInput("own-a")),
      { ok: false, kind: "invalid", problem: "machine_owner_required" },
      "not public and not the owner: refused at once, not waiting",
    );
    await changes.applyMachineServices(ownerMachine, 3, jupyter(true), member.id);
    assert.equal((await signedRoute(claimed.route.id))?.kind, "machine", "owner confirmed: live");
    const owned = await changes.create(asMember, ownerInput("own-b"));
    assert.ok(owned.ok, JSON.stringify(owned));
    // The service stops being public: both wait again (no traffic), kept.
    await changes.applyMachineServices(ownerMachine, 4, jupyter(false), member.id);
    assert.equal(await signedRoute(claimed.route.id), undefined, "live → waiting");
    assert.equal(await signedRoute(owned.route.id), undefined);
    assert.equal(await db.appRoute.count({ where: { machineId: ownerMachine } }), 2);
    await changes.applyMachineEvents(ownerMachine, [{ type: "machine_removed" }]);
    await db.connectMachinePolicy.deleteMany({
      where: { machineId: { in: [machineId, ownerMachine] } },
    });
  }

  {
    // An in-cluster Service name that does not resolve (no such Service here): saved in its
    // full form, left out of the signed configuration, and reported as such; a host name that
    // is not a Service is still refused.
    const named = await ok("/admin/app-routes", {
      ...input("svc"),
      upstream: { scheme: "http", host: `Later-${suffix}.Lab.svc`, port: 80, insecure: false },
    });
    assert.equal(named.upstream.host, `later-${suffix}.lab.svc.cluster.local`);
    assert.ok(!(await served()).routes.some((item) => item.id === named.id));
    assert.deepEqual((await gatewaySync(db, [named.id])).notServed, [
      { routeId: named.id, code: "service_not_found" },
    ]);
    const other = await call("/admin/app-routes", {
      ...input("dns"),
      upstream: { scheme: "http", host: "grafana.example.com", port: 80, insecure: false },
    });
    assert.deepEqual([other.status, other.body], [400, { error: "not_ip" }]);
    const system = await call("/admin/app-routes", {
      ...input("sys"),
      upstream: { scheme: "http", host: "kube-dns.kube-system.svc", port: 53, insecure: false },
    });
    assert.deepEqual([system.status, system.body], [400, { error: "blocked_target" }]);
    await ok(`/admin/app-routes/${named.id}/delete`, {});
  }

  process.stdout.write(
    "Route changes: coalesced compiles (50-change bursts, receipts name a containing version), concurrent field merge and 409 naming the editor, CLI source, revert revalidated, history, machine routes (waiting → live → waiting, owner rule, P5, leases).\n",
  );
} finally {
  const routes = await db.appRoute.findMany({ select: { id: true, applicationId: true } });
  for (const route of routes) {
    await db.appRoute.delete({ where: { id: route.id } });
    await db.application.delete({ where: { id: route.applicationId } });
  }
  await db.gatewayConfigVersion.deleteMany({});
  await db.upstreamNetwork.deleteMany({});
  await db.auditEvent.deleteMany({});
  await db.session.deleteMany({ where: { userId: admin.id } });
  await db.user.deleteMany({ where: { id: admin.id } });
  await db.$disconnect();
}
