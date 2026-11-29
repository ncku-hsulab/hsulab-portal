import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { latestPublished } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// The auto-apply write path against a real database: each change signs its configuration in
// its own transaction, concurrent saves serialize (advisory lock) without losing a change,
// stale saves merge by field or answer 409, revert is validated again, CLI saves are recorded.
// Run: node --env-file=.env.local apps/api/test/route-changes.integration.ts
// (an isolated, migrated database; ROUTE_CHANGES_TEST_DATABASE picks it)
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.host !== "127.0.0.1:55432")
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

  // Create: revision 1 and a signed version in the same transaction.
  const route = await ok("/admin/app-routes", input("one"));
  assert.equal(route.receipt.revision, 1);
  assert.equal((await served()).routes[0]!.id, route.id);
  assert.equal(route.receipt.configVersion, (await latestPublished(db))!.version);
  assert.ok(route.receipt.generation >= 0);

  // Ten saves at once, each from revision 1 and each to its own route: all of them land and
  // the newest version carries every one (compiles are serialized by the advisory lock).
  const many = await Promise.all(
    Array.from({ length: 10 }, (_, index) => ok("/admin/app-routes", input(`many${index}`))),
  );
  const versions = many.map((item) => item.receipt.configVersion).sort((a, b) => a - b);
  assert.equal(new Set(versions).size, 10, "one version per change");
  assert.equal((await served()).routes.length, 11, "nothing was lost");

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
  assert.equal((await served()).routes[0]!.upstream.host, "10.71.0.9", "nothing changed");
  const missing = await call(`/admin/app-routes/${route.id}/revert`, {
    toRevision: 999,
    expectedRevision: current + 1,
  });
  assert.equal(missing.status, 200, "a revision ahead of the route is a no-op");
  // A network in use cannot go, so no route is ever left outside the approved networks.
  const other = (await db.upstreamNetwork.findFirstOrThrow({ where: { cidr: "10.71.0.0/16" } })).id;
  assert.equal((await call(`/admin/app-routes/networks/${other}/delete`, {})).status, 409);

  // History pages newest first, with who saved it.
  const history = (await call(`/admin/app-routes/${route.id}/history`)).body as {
    revisions: { revision: number; actor: { name: string } | null; snapshot: unknown }[];
    nextCursor: number | null;
  };
  assert.equal(history.revisions[0]!.revision, current + 1);
  assert.deepEqual(history.revisions[0]!.actor, { id: admin.id, name: "Route editor" });
  assert.ok(history.revisions.every((item) => item.snapshot !== null));
  assert.equal(history.nextCursor, null);

  process.stdout.write(
    "Route changes: version per change in the same transaction, 10 concurrent creates without loss, concurrent field merge and 409 naming the editor, CLI source, revert revalidated, history.\n",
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
