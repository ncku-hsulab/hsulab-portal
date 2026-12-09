import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// A dedicated local test database only (loopback, portal_*_test), never the application's.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.hostname !== "127.0.0.1" || !/^\/portal_\w+_test$/.test(databaseUrl.pathname))
  throw new Error("Use a dedicated local container test database");
const db = createDb(databaseUrl.href);
const config = readConfig(process.env);
const api = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
const prefix = `tab-bar-${randomUUID().slice(0, 8)}`;
const users = [randomUUID(), randomUUID()];
const tokens = [sessionToken(), sessionToken()];

function call(user: number, method: string, path: string, body?: object) {
  return api.request(path, {
    method,
    headers: {
      origin: config.PUBLIC_ORIGIN,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${tokens[user]}`,
      ...(body ? { "content-type": "application/json" } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
const me = async (user: number) =>
  ((await (await call(user, "GET", "/api/v1/me")).json()) as { tabBar: unknown }).tabBar;

try {
  const roles = await Promise.all(
    ["member", "admin"].map((key) =>
      db.role.upsert({ where: { key }, update: {}, create: { key, label: key } }),
    ),
  );
  for (let index = 0; index < users.length; index++)
    await db.user.create({
      data: {
        id: users[index]!,
        username: `${prefix}-${index}`,
        email: `${prefix}-${index}@lab.example`,
        displayName: prefix,
        status: "ACTIVE",
        emailVerifiedAt: new Date(),
        // 0: a member; 1: an administrator.
        roles: { create: roles.slice(0, index + 1).map((role) => ({ roleId: role.id })) },
        sessions: {
          create: {
            tokenHash: sessionDigest(tokens[index]!),
            authMethod: "EMAIL",
            factor: "PASSKEY",
            expiresAt: new Date(Date.now() + 600_000),
          },
        },
      },
    });

  // New people: the default order (empty lists), in /me for the first paint.
  assert.deepEqual(await me(0), { workspace: [], console: [] });

  const mine = ["/docs", "/account", "/", "/mailbox"];
  const saved = await call(0, "PUT", "/api/v1/me/tab-bar", { context: "workspace", tabs: mine });
  assert.equal(saved.status, 200);
  assert.deepEqual(await saved.json(), { workspace: mine, console: [] });
  assert.deepEqual(await me(0), { workspace: mine, console: [] });
  // Only the person's own bar changed.
  assert.deepEqual(await me(1), { workspace: [], console: [] });

  // The server checks every choice, whatever the page sent.
  for (const tabs of [
    ["/docs", "/account", "/"],
    ["/docs", "/docs", "/", "/mailbox"],
    ["/security", "/account", "/", "/mailbox"],
    ["/admin", "/account", "/", "/mailbox"],
  ])
    assert.equal(
      (await call(0, "PUT", "/api/v1/me/tab-bar", { context: "workspace", tabs })).status,
      400,
      `refused ${tabs.join(" ")}`,
    );
  assert.deepEqual(await me(0), { workspace: mine, console: [] });

  // 管理主控台's bar: administrators only.
  const consoleTabs = ["/admin/users", "/admin", "/admin/audit", "/"];
  assert.equal(
    (await call(0, "PUT", "/api/v1/me/tab-bar", { context: "console", tabs: consoleTabs })).status,
    403,
  );
  assert.equal(
    (await call(1, "PUT", "/api/v1/me/tab-bar", { context: "console", tabs: consoleTabs })).status,
    200,
  );
  assert.deepEqual(await me(1), { workspace: [], console: consoleTabs });

  // An empty list goes back to the default order.
  await call(0, "PUT", "/api/v1/me/tab-bar", { context: "workspace", tabs: [] });
  assert.deepEqual(await me(0), { workspace: [], console: [] });
  console.log(
    "Tab bar: default, save, per-person, validation, console admin-only and reset passed.",
  );
} finally {
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
}
