import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_admin_create_test";
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const suffix = randomUUID().slice(0, 8);
for (const key of ["admin", "member"])
  await db.role.upsert({
    where: { key },
    update: {},
    create: { key, label: key },
  });
const admin = await db.user.create({
  data: {
    username: `create-test-admin-${suffix}`,
    email: `create-test-admin-${suffix}@hsulab.test`,
    displayName: "Create Test Admin",
    status: "ACTIVE",
    emailVerifiedAt: new Date(),
    roles: { create: [{ role: { connect: { key: "admin" } } }] },
  },
});
const token = sessionToken();
await db.session.create({
  data: {
    userId: admin.id,
    tokenHash: sessionDigest(token),
    authMethod: "EMAIL",
    factor: "PASSKEY",
    expiresAt: new Date(Date.now() + 600_000),
  },
});
const notices: string[] = [];
let failNotice = false;
const api = createApp({
  db,
  config,
  mailer: {
    async sendCode() {},
    async sendNotice(to) {
      if (failNotice) throw new Error("provider rejected");
      notices.push(to);
    },
  },
});

function post(path: string, body: object) {
  return api.request(path, {
    method: "POST",
    headers: {
      origin: config.PUBLIC_ORIGIN,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

const username = `create-test-${suffix}`;
const slug = `create-test-${suffix}`;
try {
  const users = await Promise.all([
    post("/api/v1/admin/users", {
      username,
      email: `${username}@hsulab.test`,
      displayName: "Create Test Member",
      roles: ["member"],
    }),
    post("/api/v1/admin/users", {
      username,
      email: `${username}@hsulab.test`,
      displayName: "Create Test Member",
      roles: ["member"],
    }),
  ]);
  assert.deepEqual(users.map((response) => response.status).sort(), [201, 409]);
  assert.equal(await db.user.count({ where: { username } }), 1);
  const created = await users.find((response) => response.status === 201)!.json();
  assert.equal(created.invitation, "accepted");
  assert.deepEqual(notices, [`${username}@hsulab.test`]);
  assert.equal((await post(`/api/v1/admin/users/${created.id}/invitation`, {})).status, 429);
  const changeStatus = (status: string) =>
    api.request(`/api/v1/admin/users/${created.id}`, {
      method: "PATCH",
      headers: {
        origin: config.PUBLIC_ORIGIN,
        cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ status }),
    });
  assert.equal((await changeStatus("DISABLED")).status, 200);
  assert.equal((await post(`/api/v1/admin/users/${created.id}/invitation`, {})).status, 400);
  assert.equal((await changeStatus("ACTIVE")).status, 400);
  assert.equal((await changeStatus("PENDING")).status, 200);
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: created.id } })).emailVerifiedAt,
    null,
  );
  failNotice = true;
  const failed = await post("/api/v1/admin/users", {
    username: username + "-f",
    email: `${username}-f@hsulab.test`,
    displayName: "Failed Notice",
    roles: ["member"],
  });
  assert.equal(failed.status, 201);
  assert.equal((await failed.json()).invitation, "failed");
  assert.equal(await db.user.count({ where: { username: username + "-f", status: "PENDING" } }), 1);
  assert.equal(
    await db.auditEvent.count({ where: { actorId: admin.id, action: "user.create" } }),
    2,
  );
  for (const response of users)
    assert.equal(response.headers.get("cache-control"), "private, no-store");

  const applications = await Promise.all([
    post("/api/v1/admin/apps", {
      slug,
      name: "Create Test App",
      category: "Test",
      type: "BOOKMARK",
      url: "https://example.test/",
      roles: ["member"],
    }),
    post("/api/v1/admin/apps", {
      slug,
      name: "Create Test App",
      category: "Test",
      type: "BOOKMARK",
      url: "https://example.test/",
      roles: ["member"],
    }),
  ]);
  assert.deepEqual(applications.map((response) => response.status).sort(), [201, 409]);
  assert.equal(await db.application.count({ where: { slug } }), 1);
  assert.equal(
    await db.auditEvent.count({ where: { actorId: admin.id, action: "application.create" } }),
    1,
  );
  process.stdout.write("Concurrent admin creates return 201/409 without duplicate rows.\n");
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: admin.id } });
  await db.application.deleteMany({ where: { slug } });
  await db.user.deleteMany({ where: { username: { in: [username, username + "-f"] } } });
  await db.user.delete({ where: { id: admin.id } });
  await db.$disconnect();
}
