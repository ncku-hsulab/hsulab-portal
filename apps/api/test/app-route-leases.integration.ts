import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import {
  deleteExpiredLeases,
  goneReason,
  TEMPORARY_LEASE_MS,
} from "../src/features/app-routes/leases.ts";
import { latestPublished } from "../src/features/app-routes/store.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run: node --env-file=.env.local apps/api/test/app-route-leases.integration.ts
// (an isolated portal_leases_test database with the committed migrations applied)
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
const databaseName = process.env.APP_ROUTE_LEASES_TEST_DATABASE ?? "portal_leases_test";
assert.match(databaseName, /^portal_[a-z0-9_]+_test$/, "Only an isolated test database");
databaseUrl.pathname = `/${databaseName}`;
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
assert.equal(await db.appRoute.count(), 0, "Lease checks need an empty isolated database");

// CLI bearer tokens resolve to a central session; the fake stands in for the OIDC provider.
const grants = new Map<string, { sessionId: string; userId: string }>();
const app = createApp({
  db,
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
  accessTokens: async (token) => grants.get(token) ?? null,
});
const suffix = randomUUID().slice(0, 6);
const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
await role("admin");
await role("member");
const person = (name: string, roleKey: string) =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: [{ role: { connect: { key: roleKey } } }] },
    },
  });
const owner = await person("lease-owner", "member");
const other = await person("lease-other", "member");
const adminUser = await person("lease-admin", "admin");
const people = [owner.id, other.id, adminUser.id];

async function bearerFor(userId: string) {
  const session = await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(sessionToken()),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  const token = `cli-${randomUUID()}`;
  grants.set(token, { sessionId: session.id, userId });
  return token;
}

try {
  const ownerToken = await bearerFor(owner.id);
  const otherToken = await bearerFor(other.id);
  const adminToken = await bearerFor(adminUser.id);
  const call = (path: string, token: string, body?: unknown) =>
    app.request(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const heartbeat = (id: string, token = ownerToken) =>
    app.request(`/api/v1/admin/app-routes/${id}/heartbeat`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
    });
  await db.upstreamNetwork.create({ data: { cidr: "10.70.0.0/16", label: "lab" } });
  const input = (label: string, extra: Record<string, unknown> = {}) => ({
    name: label,
    hostnameLabel: `${label}-${suffix}`,
    upstream: { scheme: "http", host: "10.70.20.5", port: 8080, insecure: false },
    enabled: true,
    access: "SSO",
    accessRoles: [],
    sourceAllowlist: [],
    listed: false,
    directoryRoles: [],
    ...extra,
  });
  type Route = {
    id: string;
    lease: {
      kind: string;
      expiresAt: string | null;
      lastSeenAt: string | null;
      device: string | null;
    } | null;
  };
  const create = async (label: string, extra: Record<string, unknown>) => {
    const response = await call("/admin/app-routes", ownerToken, input(label, extra));
    assert.equal(response.status, 200, await response.clone().text());
    return (await response.json()) as Route;
  };
  const served = async () => (await latestPublished(db))?.config.routes.map((r) => r.id) ?? [];

  // Creating with a lease: temporary expires ~120 s out; service never expires.
  const before = Date.now();
  const temporary = await create("tmp", { lease: "temporary", leaseDevice: "lab-mac" });
  assert.equal(temporary.lease?.kind, "TEMPORARY");
  assert.equal(temporary.lease?.device, "lab-mac");
  const expires = Date.parse(temporary.lease!.expiresAt!);
  assert.ok(
    expires >= before + TEMPORARY_LEASE_MS - 1000 && expires <= Date.now() + TEMPORARY_LEASE_MS,
  );
  const service = await create("svc", { lease: "service", leaseDevice: "lab-linux" });
  assert.equal(service.lease?.kind, "SERVICE");
  assert.equal(service.lease?.expiresAt, null);
  const manual = await create("manual", {});
  assert.equal(manual.lease, null);
  assert.equal(
    (await call("/admin/app-routes", ownerToken, input("bad", { lease: "forever" }))).status,
    400,
  );
  // A lease is set at creation only.
  const patch = await app.request(`/api/v1/admin/app-routes/${manual.id}`, {
    method: "PATCH",
    headers: { authorization: `Bearer ${ownerToken}`, "content-type": "application/json" },
    body: JSON.stringify({ expectedRevision: 1, lease: "service" }),
  });
  assert.equal(patch.status, 400);
  // Created routes are served at once; nobody publishes.
  assert.deepEqual(new Set(await served()), new Set([temporary.id, service.id, manual.id]));

  // Heartbeats: owner and admin may, another member sees nothing; unleased routes say so.
  await db.appRoute.update({
    where: { id: temporary.id },
    data: { leaseExpiresAt: new Date(Date.now() + 5_000) },
  });
  const beat = await heartbeat(temporary.id);
  assert.equal(beat.status, 200);
  const beatBody = (await beat.json()) as { expiresAt: string; lastSeenAt: string };
  assert.ok(Date.parse(beatBody.expiresAt) > Date.now() + TEMPORARY_LEASE_MS - 5_000);
  assert.equal((await heartbeat(temporary.id, adminToken)).status, 200);
  assert.equal((await heartbeat(temporary.id, otherToken)).status, 404);
  assert.equal((await heartbeat(manual.id)).status, 409);
  assert.equal((await heartbeat(randomUUID())).status, 404);
  const serviceBeat = (await (await heartbeat(service.id)).json()) as { expiresAt: null };
  assert.equal(serviceBeat.expiresAt, null);
  // Without a bearer token it is an ordinary cookie request: other origins are refused, and
  // the Portal's own origin still needs a session.
  const anonymous = (headers: Record<string, string>) =>
    app.request(`/api/v1/admin/app-routes/${service.id}/heartbeat`, { method: "POST", headers });
  assert.equal((await anonymous({})).status, 403);
  assert.equal((await anonymous({ origin: new URL(config.PUBLIC_ORIGIN).origin })).status, 401);

  // Expiry: only TEMPORARY routes past their lease go; service routes never expire.
  await db.appRoute.updateMany({
    where: { id: { in: [temporary.id, service.id] } },
    data: { leaseExpiresAt: new Date(Date.now() - 1_000) },
  });
  // A heartbeat after expiry does not revive the lease.
  const late = await heartbeat(temporary.id);
  assert.equal(late.status, 410);
  assert.deepEqual(await late.json(), { error: "route_deleted", reason: "lease_expired" });
  const versionBeforeExpiry = (await latestPublished(db))!.version;
  assert.deepEqual(await deleteExpiredLeases(db, config), [temporary.id]);
  assert.ok(await db.appRoute.findUnique({ where: { id: service.id } }));
  assert.equal(await db.appRoute.count({ where: { id: temporary.id } }), 0);
  assert.equal(
    await db.auditEvent.count({
      where: { action: "app_route.lease_expired", targetId: temporary.id },
    }),
    1,
  );
  // The expiry compiled the configuration without it right after its commit.
  const after = await latestPublished(db);
  assert.equal(after!.version, versionBeforeExpiry + 1);
  assert.deepEqual(
    new Set(after!.config.routes.map((r) => r.id)),
    new Set([service.id, manual.id]),
  );
  assert.equal(after!.publishedBy, null, "the lease job is no one");
  assert.equal(await db.appRouteRevision.count({ where: { routeId: temporary.id } }), 0);

  // Gone routes answer 410 to their owner (and admins), 404 to anyone else.
  assert.deepEqual(await (await heartbeat(temporary.id)).json(), {
    error: "route_deleted",
    reason: "lease_expired",
  });
  assert.equal((await heartbeat(temporary.id, adminToken)).status, 410);
  assert.equal((await heartbeat(temporary.id, otherToken)).status, 404);

  // Deleted on the web: the service's next heartbeat learns it, and the removal is published.
  assert.equal((await call(`/admin/app-routes/${service.id}/delete`, adminToken, {})).status, 200);
  const gone = await heartbeat(service.id);
  assert.equal(gone.status, 410);
  assert.deepEqual(await gone.json(), { error: "route_deleted", reason: "deleted" });
  assert.deepEqual(await served(), [manual.id]);
  // A route a team role owned: anyone holding that role (as recorded) learns why it is gone.
  const teamGone = randomUUID();
  await db.auditEvent.create({
    data: {
      action: "app_route.delete",
      targetType: "app_route",
      targetId: teamGone,
      outcome: "success",
      detail: { ownerId: null, ownerRoleKey: "team:1234abcd" },
    },
  });
  const viewer = (roles: string[]) => ({ userId: other.id, isAdmin: false, roles });
  assert.equal(await goneReason(db, teamGone, viewer(["member", "team:1234abcd"])), "deleted");
  assert.equal(await goneReason(db, teamGone, viewer(["member"])), null);

  // Any deletion takes effect at once, hand-made routes included.
  const versionBefore = (await latestPublished(db))!.version;
  const deletedManual = await call(`/admin/app-routes/${manual.id}/delete`, ownerToken, {});
  const deletedBody = (await deletedManual.json()) as Record<string, unknown>;
  assert.equal(deletedBody.gatewayVersion, versionBefore + 1);
  assert.equal(deletedBody.removalPending, false);
  assert.deepEqual(await served(), []);

  process.stdout.write(
    "App route leases: create temporary/service, heartbeat permissions, no revival after expiry, expiry through the change service (compiled after its commit), 410 after web delete.\n",
  );
} finally {
  const routes = await db.appRoute.findMany({ select: { id: true, applicationId: true } });
  for (const route of routes) {
    await db.appRoute.delete({ where: { id: route.id } });
    await db.application.delete({ where: { id: route.applicationId } });
  }
  await db.application.deleteMany({ where: { slug: { startsWith: "route-" } } });
  await db.gatewayConfigVersion.deleteMany({});
  await db.upstreamNetwork.deleteMany({});
  await db.auditEvent.deleteMany({});
  await db.session.deleteMany({ where: { userId: { in: people } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.$disconnect();
}
