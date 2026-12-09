import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { mailboxWhere, manageableWhere } from "../src/features/mailbox/access.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run: DATABASE_URL=… OTP_SECRET=… PUBLIC_ORIGIN=http://localhost:5174 \
//   node apps/api/test/mailbox-admin-flow.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
if (databaseUrl.pathname !== "/portal_mailbox_admin_test")
  throw new Error("Use the dedicated portal_mailbox_admin_test database");
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "Mailbox admin checks need an empty isolated user database");
assert.equal(await db.mailbox.count(), 0);
const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const origin = new URL(config.PUBLIC_ORIGIN).origin;
const suffix = randomUUID().slice(0, 6);

const role = async (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
await role("admin");
await role("member");
const student = await role(`student-${suffix}`);
const person = (name: string, roleKeys: string[], status: "ACTIVE" | "DISABLED" = "ACTIVE") =>
  db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@hsulab.test`,
      displayName: name,
      status,
      emailVerifiedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
    },
  });
const adminUser = await person("mail-admin", ["admin"]);
const memberUser = await person("mail-member", ["member"]);
const otherUser = await person("mail-other", [student.key]);
const disabledUser = await person("mail-gone", ["member"], "DISABLED");
const users = [adminUser, memberUser, otherUser, disabledUser].map((user) => user.id);

async function signIn(userId: string) {
  const token = sessionToken();
  await db.session.create({
    data: {
      userId,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
}
const can = async (userId: string, mailboxId: string) => ({
  read: (await db.mailbox.count({ where: { id: mailboxId, ...mailboxWhere(userId) } })) === 1,
  manage: (await db.mailbox.count({ where: { id: mailboxId, ...manageableWhere(userId) } })) === 1,
});

try {
  const adminCookie = await signIn(adminUser.id);
  const memberCookie = await signIn(memberUser.id);
  const call = (path: string, body?: unknown, cookie = adminCookie, method?: string) =>
    app.request(`/api/v1${path}`, {
      method: method ?? (body === undefined ? "GET" : "POST"),
      headers: {
        cookie,
        origin,
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;
  type Box = { id: string; revision: number; enabled: boolean; roles: unknown[] };

  // Admin only, and state changes need the Portal origin.
  assert.equal((await call("/admin/mailboxes", undefined, memberCookie)).status, 403);
  assert.equal((await call("/admin/mailboxes", undefined, "")).status, 401);
  const crossSite = await app.request("/api/v1/admin/mailboxes", {
    method: "POST",
    headers: {
      cookie: adminCookie,
      origin: "https://evil.example",
      "content-type": "application/json",
    },
    body: "{}",
  });
  assert.equal(crossSite.status, 403);

  // Shared mailbox granted to roles: members read, admins manage.
  const sharedInput = {
    label: "實驗室公用",
    address: `lab-${suffix}@hsulab.net`,
    kind: "shared",
    roles: [
      { key: "member", canManage: false },
      { key: "admin", canManage: true },
    ],
  };
  assert.equal(
    (await call("/admin/mailboxes", { ...sharedInput, address: "x@example.com" })).status,
    400,
  );
  assert.equal(
    await error(
      await call("/admin/mailboxes", {
        ...sharedInput,
        roles: [],
        members: [],
      }),
    ),
    "access_required",
  );
  assert.equal(
    await error(
      await call("/admin/mailboxes", {
        ...sharedInput,
        roles: [{ key: "nobody", canManage: true }],
      }),
    ),
    "unknown_role",
  );
  const sharedResponse = await call("/admin/mailboxes", sharedInput);
  assert.equal(sharedResponse.status, 201);
  const shared = (await sharedResponse.json()) as Box;
  assert.equal((await call("/admin/mailboxes", sharedInput)).status, 409);
  assert.deepEqual(await can(memberUser.id, shared.id), { read: true, manage: false });
  assert.deepEqual(await can(adminUser.id, shared.id), { read: true, manage: true });
  assert.deepEqual(await can(otherUser.id, shared.id), { read: false, manage: false });

  // A role grant follows the role: giving the role grants access, taking it away revokes it.
  await db.userRole.create({
    data: { userId: otherUser.id, roleId: (await role("member")).id },
  });
  assert.deepEqual(await can(otherUser.id, shared.id), { read: true, manage: false });
  await db.userRole.deleteMany({ where: { userId: otherUser.id, role: { key: "member" } } });
  assert.deepEqual(await can(otherUser.id, shared.id), { read: false, manage: false });

  // People can be granted next to roles; disabled accounts cannot be added.
  assert.equal(
    await error(
      await call(
        `/admin/mailboxes/${shared.id}`,
        {
          expectedRevision: shared.revision,
          members: [{ userId: disabledUser.id, canManage: false }],
        },
        adminCookie,
        "PATCH",
      ),
    ),
    "invalid_members",
  );
  const withPerson = (await (
    await call(
      `/admin/mailboxes/${shared.id}`,
      {
        expectedRevision: shared.revision,
        members: [{ userId: otherUser.id, canManage: true }],
      },
      adminCookie,
      "PATCH",
    )
  ).json()) as Box;
  assert.equal(withPerson.revision, shared.revision + 1);
  assert.deepEqual(await can(otherUser.id, shared.id), { read: true, manage: true });
  // Edits from a stale revision are refused.
  assert.equal(
    await error(
      await call(
        `/admin/mailboxes/${shared.id}`,
        { expectedRevision: shared.revision, label: "late" },
        adminCookie,
        "PATCH",
      ),
    ),
    "mailbox_changed",
  );

  // Disabling closes access; the mailbox keeps its address and mail (never quarantine).
  const disabled = (await (
    await call(
      `/admin/mailboxes/${shared.id}`,
      { expectedRevision: withPerson.revision, enabled: false },
      adminCookie,
      "PATCH",
    )
  ).json()) as Box;
  assert.equal(disabled.enabled, false);
  assert.deepEqual(await can(adminUser.id, shared.id), { read: false, manage: false });

  // Personal mailboxes: an explicit owner only; roles never reach them.
  assert.equal(
    await error(
      await call("/admin/mailboxes", {
        label: "個人",
        address: `me-${suffix}@hsulab.net`,
        kind: "personal",
        ownerId: memberUser.id,
        roles: [{ key: "admin", canManage: true }],
      }),
    ),
    "personal_grants",
  );
  const personal = (await (
    await call("/admin/mailboxes", {
      label: "個人",
      address: `me-${suffix}@hsulab.net`,
      kind: "personal",
      ownerId: memberUser.id,
    })
  ).json()) as Box;
  assert.deepEqual(await can(memberUser.id, personal.id), { read: true, manage: true });
  assert.deepEqual(await can(adminUser.id, personal.id), { read: false, manage: false });
  assert.equal(
    await error(
      await call(
        `/admin/mailboxes/${personal.id}`,
        { expectedRevision: personal.revision, roles: [{ key: "admin", canManage: false }] },
        adminCookie,
        "PATCH",
      ),
    ),
    "personal_grants",
  );

  // The quarantine mailbox cannot be switched off.
  const quarantine = await db.mailbox.create({
    data: {
      label: "隔離匣",
      kind: "quarantine",
      roleAccess: { create: [{ roleId: (await role("admin")).id, canManage: true }] },
    },
  });
  assert.deepEqual(await can(adminUser.id, quarantine.id), { read: true, manage: true });
  assert.equal(
    await error(
      await call(
        `/admin/mailboxes/${quarantine.id}`,
        { expectedRevision: quarantine.revision, enabled: false },
        adminCookie,
        "PATCH",
      ),
    ),
    "quarantine_required",
  );

  const overview = (await (await call("/admin/mailboxes")).json()) as {
    mailboxes: Box[];
    people: unknown[];
  };
  assert.equal(overview.mailboxes.length, 3);
  assert.equal(overview.people.length, 4);
  assert.ok(
    await db.auditEvent.count({ where: { actorId: adminUser.id, action: "mailbox.update" } }),
  );

  process.stdout.write(
    "Mailbox admin: admin-only, origin check, role grants follow roles, people grants, revisions, disable, personal owners only, quarantine stays on.\n",
  );
} finally {
  await db.mailbox.deleteMany({});
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.role.deleteMany({ where: { key: student.key } });
  await db.$disconnect();
}
