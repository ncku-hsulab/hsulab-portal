import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { nasMarker, nasUsername } from "../src/features/nas/accounts.ts";
import { processNasDeletions } from "../src/features/nas/deletion-job.ts";
import { withDsm, type DsmSession } from "../src/features/nas/dsm.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";
import { startFakeDsm } from "./fake-dsm.ts";

// Deleting a member: the review, the transaction, and the NAS deletion worked off by the job
// against a fake DSM (never the real NAS).
// Run: DATABASE_URL=postgresql://…@127.0.0.1:<port>/portal_member_deletion_test node apps/api/test/member-deletion.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
assert.equal(databaseUrl.protocol, "postgresql:");
assert.ok(isLocalTestHost(databaseUrl.host), "local integration PostgreSQL only");
assert.equal(databaseUrl.pathname, "/portal_member_deletion_test", "dedicated database only");
const BASE = "/admin/portal-deleted-homes";
const dsm = await startFakeDsm();
const config = readConfig({
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  OTP_SECRET: "local-integration-only-".repeat(2),
  NAS_SYNC_ENABLED: "true",
  NAS_DELETED_HOMES_FOLDER: BASE,
  ...dsm.env,
});
const db = createDb(databaseUrl.href);
const api = createApp({
  db,
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
  oauthProviders: new Map(),
});
const prefix = `del-${randomUUID().slice(0, 8)}`;
const userIds: string[] = [];

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
async function person(label: string, roleKey = "member") {
  const user = await db.user.create({
    data: {
      username: `${prefix}-${label}`,
      email: `${prefix}-${label}@example.test`,
      displayName: label,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: { role: { connect: { key: roleKey } } } },
    },
  });
  userIds.push(user.id);
  return user;
}
async function session(userId: string, recent = true) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
      verifiedAt: recent ? new Date() : new Date(0),
    },
  });
  return token;
}
function call(path: string, token: string, method = "GET") {
  return api.request(`/api/v1${path}`, {
    method,
    headers: {
      origin: config.PUBLIC_ORIGIN,
      "content-type": "application/json",
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
    },
    ...(method === "POST" ? { body: "{}" } : {}),
  });
}
async function expectError(response: Response, status: number, error: string) {
  assert.equal(response.status, status);
  assert.deepEqual(await response.json(), { error });
}
/** A member with a NAS account Portal made, as DSM has it. */
async function withNas(user: { id: string; username: string }, home: boolean) {
  const username = nasUsername(config, user.id, user.username);
  await db.user.update({
    where: { id: user.id },
    data: { nasTier: "MEMBER", nasAccessUpdatedAt: new Date() },
  });
  await db.nasAccount.create({
    data: { userId: user.id, username, nasUid: 1500 + userIds.length, status: "ACTIVE" },
  });
  dsm.users.set(username, {
    name: username,
    uid: 1500 + userIds.length,
    description: nasMarker(config, user.id),
    expired: "normal",
  });
  if (home) {
    dsm.folders.add(`/homes/${username}`);
    dsm.folders.add(`/homes/${username}/data.csv`);
  }
  return username;
}
/** One job pass; the DSM sign-in happens on first use, as in the job (and fails while down). */
const pass = () =>
  processNasDeletions(db, config, () => withDsm(config, async (sid: DsmSession) => sid));
const auditOf = (targetId: string, action: string) =>
  db.auditEvent.findMany({ where: { targetId, action }, orderBy: { createdAt: "asc" } });

try {
  await role("admin");
  await role("member");
  const admin = await person("admin", "admin");
  // Job failures are IT notifications: only administrators with the switch on hear them.
  await db.user.update({ where: { id: admin.id }, data: { itNotifications: true } });
  const member = await person("member");
  const leaver = await person("leaver");
  const adminToken = await session(admin.id);
  const staleAdmin = await session(admin.id, false);
  const memberToken = await session(member.id);
  await session(leaver.id);
  const nasName = await withNas(leaver, true);
  dsm.users.set("hsu_lab", { name: "hsu_lab", uid: 1024, description: "", expired: "normal" });
  dsm.folders.add("/homes/hsu_lab");

  const app = await db.application.create({
    data: {
      slug: `${prefix}-notes`,
      name: `${prefix} Notes`,
      category: "工具",
      type: "BOOKMARK",
      url: "https://notes.example.org/",
      ownerId: leaver.id,
    },
  });
  const box = await db.mailbox.create({
    data: {
      label: "Leaver",
      address: `${prefix}@hsulab.test`,
      kind: "personal",
      ownerId: leaver.id,
      access: { create: { userId: leaver.id, canManage: true } },
    },
  });
  const machineId = randomUUID();
  await db.connectMachinePolicy.create({
    data: { machineId, policyVersion: 1, ownerUserId: leaver.id },
  });

  // The review: everything that goes, changes hands or stays.
  await expectError(
    await call(`/admin/users/${leaver.id}/deletion`, memberToken),
    403,
    "forbidden",
  );
  const previewResponse = await call(`/admin/users/${leaver.id}/deletion`, adminToken);
  assert.equal(previewResponse.status, 200);
  const preview = (await previewResponse.json()) as Record<string, unknown>;
  assert.equal(preview.self, false);
  assert.equal(preview.sessions, 1);
  assert.deepEqual(preview.nas, { username: nasName });
  assert.deepEqual(preview.mailboxes, [
    { id: box.id, address: `${prefix}@hsulab.test`, label: "Leaver" },
  ]);
  assert.deepEqual(preview.apps, [
    { id: app.id, slug: app.slug, name: app.name, hostname: null, memberZone: false },
  ]);
  assert.equal(preview.machines, 1);
  assert.deepEqual(preview.roles, ["member"]);
  const selfPreview = (await (
    await call(`/admin/users/${admin.id}/deletion`, adminToken)
  ).json()) as {
    self: boolean;
  };
  assert.equal(selfPreview.self, true);

  // Who may delete: administrators with a recent identity check, never themselves.
  await expectError(
    await call(`/admin/users/${leaver.id}/delete`, memberToken, "POST"),
    403,
    "forbidden",
  );
  await expectError(
    await call(`/admin/users/${leaver.id}/delete`, staleAdmin, "POST"),
    403,
    "recent_login_required",
  );
  await expectError(
    await call(`/admin/users/${admin.id}/delete`, adminToken, "POST"),
    409,
    "cannot_delete_self",
  );
  assert.ok(await db.user.findUnique({ where: { id: leaver.id } }), "nothing changed yet");

  dsm.state.down = true; // The Portal deletion never waits for (or on) the NAS.
  const deleted = await call(`/admin/users/${leaver.id}/delete`, adminToken, "POST");
  assert.equal(deleted.status, 200);
  assert.deepEqual(await deleted.json(), {
    ok: true,
    nasQueued: true,
    appsHandedOver: 1,
    mailboxesHandedOver: 1,
  });
  assert.equal(await db.user.findUnique({ where: { id: leaver.id } }), null);
  assert.equal(await db.session.count({ where: { userId: leaver.id } }), 0);
  assert.equal(await db.nasAccount.count({ where: { userId: leaver.id } }), 0);
  const adminRole = await db.role.findUniqueOrThrow({ where: { key: "admin" } });
  const handed = await db.application.findUniqueOrThrow({ where: { id: app.id } });
  assert.deepEqual([handed.ownerId, handed.ownerRoleId], [null, adminRole.id]);
  const shared = await db.mailbox.findUniqueOrThrow({
    where: { id: box.id },
    include: { roleAccess: true, access: true },
  });
  assert.equal(shared.kind, "shared");
  assert.equal(shared.ownerId, null);
  assert.deepEqual(
    shared.roleAccess.map((row) => [row.roleId, row.canManage]),
    [[adminRole.id, true]],
  );
  assert.deepEqual(shared.access, []);
  const machine = await db.connectMachinePolicy.findUniqueOrThrow({ where: { machineId } });
  assert.equal(machine.ownerUserId, null);
  for (const action of [
    "user.delete",
    "user.delete.nas_queued",
    "user.delete.machine_owner_cleared",
  ])
    assert.equal((await auditOf(leaver.id, action)).length, 1, action);
  assert.equal((await auditOf(app.id, "user.delete.app_handover")).length, 1);
  assert.equal((await auditOf(box.id, "user.delete.mailbox_handover")).length, 1);
  const queued = await db.nasDeletion.findUniqueOrThrow({ where: { userId: leaver.id } });
  assert.equal(queued.username, nasName);
  assert.equal(queued.requestedById, admin.id);

  // The NAS is down: retries with back-off, administrators hear after the third failure.
  for (let attempt = 1; attempt <= 3; attempt++) {
    await db.nasDeletion.update({ where: { id: queued.id }, data: { nextAttemptAt: new Date() } });
    await pass();
  }
  const failing = await db.nasDeletion.findUniqueOrThrow({ where: { id: queued.id } });
  assert.equal(failing.doneAt, null);
  assert.equal(failing.attempts, 3, "each failed pass counts");
  assert.equal(failing.errorCode, "nas_unavailable");
  assert.ok(failing.nextAttemptAt > new Date(), "backs off");
  const alerts = await db.notification.findMany({
    where: { recipientId: admin.id, topic: "system.nas_deletion_error" },
  });
  assert.equal(alerts.length, 1, "one alert per deletion");
  assert.ok(dsm.users.has(nasName), "nothing deleted while it failed");

  // Back up: the home folder is moved, the account deleted, the backup recorded.
  dsm.state.down = false;
  await db.nasDeletion.update({ where: { id: queued.id }, data: { nextAttemptAt: new Date() } });
  await pass();
  const done = await db.nasDeletion.findUniqueOrThrow({ where: { id: queued.id } });
  const backup = `${BASE}/${nasName}-${done.createdAt.toISOString().slice(0, 10).replaceAll("-", "")}`;
  assert.ok(done.doneAt);
  assert.equal(done.outcome, "deleted");
  assert.equal(done.backupPath, backup);
  assert.equal(done.errorCode, null);
  assert.ok(!dsm.users.has(nasName));
  assert.ok(dsm.folders.has(`${backup}/${nasName}/data.csv`));
  assert.ok(dsm.users.has("hsu_lab") && dsm.folders.has("/homes/hsu_lab"), "others untouched");
  const [success] = (await auditOf(leaver.id, "nas.account_delete")).filter(
    (row) => row.outcome === "success",
  );
  assert.equal((success!.detail as { backupPath: string }).backupPath, backup);
  assert.doesNotMatch(JSON.stringify(success!.detail), /password|sid|fake-session/i);

  // A later pass leaves it alone until 30 days have passed, then removes the backup.
  await pass();
  assert.ok(dsm.folders.has(backup));
  await db.nasDeletion.update({
    where: { id: queued.id },
    data: { doneAt: new Date(Date.now() - 31 * 24 * 60 * 60_000) },
  });
  await pass();
  const removed = await db.nasDeletion.findUniqueOrThrow({ where: { id: queued.id } });
  assert.ok(removed.backupRemovedAt);
  assert.ok(![...dsm.folders].some((path) => path.startsWith(backup)));
  const removal = await auditOf(leaver.id, "nas.home_backup_remove");
  assert.equal(removal.at(-1)?.outcome, "success");
  const writesBefore = dsm.writes().length;
  await pass();
  assert.equal(dsm.writes().length, writesBefore, "nothing more to do");

  // A member without a NAS account: nothing is queued.
  const plain = await person("plain");
  const plainDeleted = await call(`/admin/users/${plain.id}/delete`, adminToken, "POST");
  assert.equal(plainDeleted.status, 200);
  assert.equal(((await plainDeleted.json()) as { nasQueued: boolean }).nasQueued, false);
  await expectError(
    await call(`/admin/users/${plain.id}/delete`, adminToken, "POST"),
    404,
    "not_found",
  );
  assert.deepEqual(dsm.unexpected, []);
  console.log("member deletion: ok");
} finally {
  const ids = [...userIds];
  await db.nasDeletion.deleteMany({ where: { userId: { in: ids } } });
  await db.mailbox.deleteMany({ where: { address: { startsWith: prefix } } });
  await db.application.deleteMany({ where: { slug: { startsWith: prefix } } });
  await db.connectMachinePolicy.deleteMany({ where: { ownerUserId: { in: ids } } });
  await db.nasAccount.deleteMany({ where: { userId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
  await dsm.close();
}
