import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const url = new URL(process.env.DATABASE_URL ?? "");
if (url.host !== "127.0.0.1:55432")
  throw new Error("This check runs only against the local container");
url.pathname = "/portal_role_flow_test";
const db = createDb(url.href);
assert.equal(
  await db.user.count(),
  0,
  "Admin integration requires an empty isolated user database",
);
const username = `operator-test-${randomUUID().slice(0, 8)}`;
const email = `${username}@hsulab.test`;
const command = (add: boolean, website = false) =>
  spawnSync(
    process.execPath,
    [
      "apps/api/src/scripts/bootstrap.ts",
      ...(add ? ["--add-admin"] : []),
      ...(website ? ["--website-admin"] : []),
      website ? username + "-site" : username,
      website ? username + "-site@hsulab.test" : email,
      "Operator Test",
    ],
    { env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" },
  );

try {
  const created = command(true);
  assert.equal(created.status, 0, created.stderr);
  const user = await db.user.findUniqueOrThrow({
    where: { username },
    include: { roles: { include: { role: true } } },
  });
  assert.equal(user.status, "PENDING");
  assert.equal(user.emailVerifiedAt, null);
  assert.deepEqual(
    user.roles.map((row) => row.role.key),
    ["admin"],
  );
  assert.equal(command(false).status, 1);
  assert.equal(command(true).status, 1);
  assert.equal(await db.user.count({ where: { username } }), 1);
  assert.equal(
    await db.auditEvent.count({
      where: { action: "operator.admin.create", targetId: user.id },
    }),
    1,
  );
  const website = command(true, true);
  assert.equal(website.status, 0, website.stderr);
  const siteUser = await db.user.findUniqueOrThrow({
    where: { username: username + "-site" },
    include: { roles: { include: { role: true } } },
  });
  assert.deepEqual(siteUser.roles.map((r) => r.role.key).sort(), ["admin", "website:admin"]);
  assert.equal(siteUser.status, "PENDING");
  assert.equal(siteUser.emailVerifiedAt, null);

  const config = readConfig({
    DATABASE_URL: url.href,
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "admin-flow-test-otp-secret-at-least-32-characters",
  });
  const app = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
  await db.user.update({
    where: { id: user.id },
    data: { status: "ACTIVE", emailVerifiedAt: new Date() },
  });
  const signedIn = async (userId: string) => {
    const token = sessionToken();
    await db.session.create({
      data: {
        userId,
        tokenHash: sessionDigest(token),
        authMethod: "EMAIL",
        verifiedAt: new Date(Date.now() - 600_000),
        expiresAt: new Date(Date.now() + 600_000),
      },
    });
    return `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  };
  const cookie = await signedIn(user.id);
  const update = (id: string, input: object, sessionCookie = cookie) =>
    app.request(`/api/v1/admin/users/${id}`, {
      method: "PATCH",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: sessionCookie,
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    });
  // PENDING is not an allowed admin update. A pending administrator is not an
  // active fallback when disabling or removing the last active administrator.
  assert.equal((await update(user.id, { status: "PENDING" })).status, 400);
  for (const input of [{ status: "DISABLED" }, { roles: ["member"] }]) {
    const blocked = await update(user.id, input);
    assert.equal(blocked.status, 409);
    assert.deepEqual(await blocked.json(), { error: "last_admin" });
  }
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).status, "ACTIVE");
  assert.equal((await update(siteUser.id, { status: "ACTIVE" })).status, 400);
  await db.user.update({ where: { id: siteUser.id }, data: { emailVerifiedAt: new Date() } });
  assert.equal((await update(siteUser.id, { status: "ACTIVE" })).status, 200);
  const otherCookie = await signedIn(siteUser.id);
  assert.equal((await update(user.id, { status: "DISABLED" })).status, 200);
  assert.equal((await app.request("/api/v1/me", { headers: { cookie } })).status, 401);
  assert.equal((await update(user.id, { status: "ACTIVE" }, otherCookie)).status, 200);
  assert.equal(
    await db.auditEvent.count({
      where: {
        action: "user.update",
        outcome: "success",
        targetId: { in: [user.id, siteUser.id] },
      },
    }),
    3,
  );
  process.stdout.write(
    "Admin creation, verification gate, last-admin transitions, session revocation and audit verified.\n",
  );
} finally {
  const users = await db.user.findMany({
    where: { username: { in: [username, username + "-site"] } },
  });
  for (const user of users) {
    await db.auditEvent.deleteMany({ where: { targetId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
  await db.$disconnect();
}
