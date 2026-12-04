import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run against the dedicated local/CI test database, never the application database.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (
  databaseUrl.host !== "127.0.0.1:55432" ||
  !/^\/portal_[a-z0-9_]+_test$/.test(databaseUrl.pathname)
)
  throw new Error("Use a dedicated local container test database");
const db = createDb(databaseUrl.href);
const config = readConfig(process.env);
const api = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const prefix = `owner-${randomUUID().slice(0, 8)}`;
const appId = randomUUID();
const people: string[] = [];

const role = (key: string) =>
  db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

async function person(name: string, roleKeys: string[]) {
  const token = sessionToken();
  const user = await db.user.create({
    data: {
      username: `${prefix}-${name}`,
      email: `${prefix}-${name}@lab.example`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roleKeys.map((key) => ({ role: { connect: { key } } })) },
      sessions: {
        create: {
          tokenHash: sessionDigest(token),
          authMethod: "EMAIL",
          expiresAt: new Date(Date.now() + 600_000),
        },
      },
    },
  });
  people.push(user.id);
  return { id: user.id, cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}` };
}

/**
 * Handing an app (and its route) to someone else, 2026-12-04: its owner may give it to another
 * active member, who is told; administrators may give it to anyone or no one. Nobody else may.
 */
try {
  await role("member");
  await role("admin");
  await role("website:member");
  const owner = await person("owner", ["member"]);
  const next = await person("next", ["member"]);
  const outsider = await person("outsider", ["website:member"]);
  const admin = await person("admin", ["admin"]);

  const patch = (cookie: string, body: unknown) =>
    api.request(`/api/v1/admin/apps/${appId}`, {
      method: "PATCH",
      headers: {
        cookie,
        origin: config.PUBLIC_ORIGIN,
        "x-requested-with": "XMLHttpRequest",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  const error = async (response: Response) => ((await response.json()) as { error: string }).error;
  const ownerOf = async () =>
    (await db.application.findUniqueOrThrow({ where: { id: appId } })).ownerId;

  await db.application.create({
    data: {
      id: appId,
      slug: `${prefix}-notes`,
      name: `${prefix}-notes`,
      category: "工具",
      type: "BOOKMARK",
      url: "https://notes.example.org/",
      enabled: true,
      ownerId: owner.id,
      roles: { create: { role: { connect: { key: "member" } } } },
      directoryRoles: { create: { role: { connect: { key: "member" } } } },
    },
  });

  // Someone who does not manage the app cannot take it.
  assert.equal((await patch(next.cookie, { ownerId: next.id })).status, 404);
  // The owner cannot leave it ownerless, nor give it to someone outside the lab's services.
  let response = await patch(owner.cookie, { ownerId: null });
  assert.equal(response.status, 403);
  assert.equal(await error(response), "owner_required");
  response = await patch(owner.cookie, { ownerId: outsider.id });
  assert.equal(response.status, 400);
  assert.equal(await error(response), "owner_not_member");
  response = await patch(owner.cookie, { ownerId: randomUUID() });
  assert.equal(await error(response), "unknown_owner");
  assert.equal(await ownerOf(), owner.id);

  // The owner can find who to hand it to: active people who can use lab services, by name.
  const candidates = async (cookie: string, query: string) =>
    api.request(`/api/v1/admin/apps/${appId}/owner-candidates?query=${encodeURIComponent(query)}`, {
      headers: { cookie, origin: config.PUBLIC_ORIGIN, "x-requested-with": "XMLHttpRequest" },
    });
  assert.equal((await candidates(next.cookie, prefix)).status, 404);
  const found = (await (await candidates(owner.cookie, prefix)).json()) as {
    people: { id: string; username: string }[];
  };
  const ids = found.people.map((person) => person.id);
  assert.ok(ids.includes(next.id) && ids.includes(admin.id) && ids.includes(owner.id));
  assert.ok(!ids.includes(outsider.id), "website-only accounts cannot own apps");

  // The owner hands it to another member, who is told.
  response = await patch(owner.cookie, { ownerId: next.id });
  assert.equal(response.status, 200);
  assert.equal(await ownerOf(), next.id);
  const notice = await db.notification.findFirst({
    where: { recipientId: next.id, topic: "membership.app_owner_transferred" },
  });
  assert.ok(notice, "the new owner is notified");
  // The former owner no longer manages it.
  assert.equal((await patch(owner.cookie, { ownerId: owner.id })).status, 404);

  // An administrator may give it to anyone, or to no one.
  assert.equal((await patch(admin.cookie, { ownerId: outsider.id })).status, 200);
  assert.equal((await patch(admin.cookie, { ownerId: null })).status, 200);
  assert.equal(await ownerOf(), null);
  console.log("app owner handoff: ok");
} finally {
  await db.notification.deleteMany({ where: { recipientId: { in: people } } });
  await db.application.deleteMany({ where: { id: appId } });
  await db.auditEvent.deleteMany({ where: { actorId: { in: people } } });
  await db.user.deleteMany({ where: { id: { in: people } } });
  await db.$disconnect();
}
