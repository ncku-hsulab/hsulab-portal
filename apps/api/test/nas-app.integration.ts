import { isLocalTestHost } from "./support/local-db.ts";
// "Needs a NAS account" is a property of the application: the NAS app gets it when created,
// administrators may set it on other OIDC apps, and it decides who sees the app.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run against the dedicated local/CI test database, never the application database.
const url = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(url.host)) throw Error("Use the dedicated local container test database");
url.pathname = "/portal_nas_app_test";
const db = createDb(url.href);
const config = readConfig({
  DATABASE_URL: url.href,
  PUBLIC_ORIGIN: "https://portal.example.test",
  OTP_SECRET: randomBytes(32).toString("hex"),
  NAS_SYNC_ENABLED: "false",
});
const api = createApp({ db, config, mailer: { async sendCode() {}, async sendNotice() {} } });
for (const key of ["admin", "member"])
  await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });

async function account(role: string, nas: boolean) {
  const suffix = randomUUID().slice(0, 8);
  const user = await db.user.create({
    data: {
      username: `nas-app-${suffix}`,
      email: `nas-app-${suffix}@example.test`,
      displayName: "NAS app check",
      status: "ACTIVE",
      nasTier: nas ? "MEMBER" : null,
      roles: { create: { role: { connect: { key: role } } } },
    },
  });
  if (nas)
    await db.nasAccount.create({
      data: {
        userId: user.id,
        username: `nas_${suffix}`,
        nasUid: 4000 + Math.floor(Math.random() * 1000),
        tier: "MEMBER",
        status: "ACTIVE",
        passwordSetAt: new Date(),
      },
    });
  const token = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return token;
}
const request = (path: string, token: string, method = "GET", body?: object) =>
  api.request(`/api/v1${path}`, {
    method,
    headers: {
      origin: config.PUBLIC_ORIGIN,
      cookie: `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`,
      "content-type": "application/json",
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

const admin = await account("admin", false);
const withNas = await account("member", true);
const withoutNas = await account("member", false);

async function create(slug: string, oidcClientId: string) {
  const response = await request("/admin/apps", admin, "POST", {
    slug,
    name: slug,
    category: "Test",
    type: "OIDC",
    url: `https://${slug}.example.test/`,
    oidcClientId,
    roles: ["member"],
  });
  assert.equal(response.status, 201, await response.clone().text());
  const { id } = (await response.json()) as { id: string };
  return db.application.update({ where: { id }, data: { enabled: true } });
}
const nas = await create("nas", config.NAS_OIDC_CLIENT_ID);
const drive = await create("drive", "drive-client");
assert.equal(nas.requiresNasAccount, true, "the NAS app needs a NAS account");
assert.equal(drive.requiresNasAccount, false, "other apps do not, until an admin says so");

const visible = async (token: string) =>
  ((await (await request("/apps", token)).json()) as { slug: string }[])
    .map((app) => app.slug)
    .sort();
assert.deepEqual(await visible(withNas), ["drive", "nas"]);
assert.deepEqual(await visible(withoutNas), ["drive"]);

// Only administrators set it, only on OIDC apps, and never off on the NAS app.
const set = (id: string, token: string, value: boolean) =>
  request(`/admin/apps/${id}`, token, "PATCH", { requiresNasAccount: value });
assert.equal((await set(nas.id, admin, false)).status, 409);
const changed = await set(drive.id, admin, true);
assert.equal(changed.status, 200);
assert.equal(((await changed.json()) as { requiresNasAccount: boolean }).requiresNasAccount, true);
assert.deepEqual(await visible(withNas), ["drive", "nas"]);
assert.deepEqual(await visible(withoutNas), []);

console.log("NAS app: flag on create, admin-only change, directory follows the NAS account");
await db.$disconnect();
