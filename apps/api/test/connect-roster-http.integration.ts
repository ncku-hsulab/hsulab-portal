// HTTP-level checks for two rules of the signed administrator roster (round 3):
//   H-2: while the genesis is not pinned, the bridge roster push answers 409 roster_not_pinned;
//   L-1: the trust-anchors read is limited to the caller's own keys, or any for an administrator.
// Run against a migrated, empty-enough test database (127.0.0.1:55460/portal_admin_roster_h1_test).
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { ADMIN_ROSTER_GENESIS } from "../src/lib/admin-roster-genesis.ts";
import { setAdminRosterState } from "../src/lib/admin-roster.ts";
import {
  BRIDGE_TOKEN_PREFIX,
  bridgeTokenDigest,
} from "../src/features/connect-bridge/credentials.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (
  databaseUrl.host !== "127.0.0.1:55460" ||
  databaseUrl.pathname !== "/portal_admin_roster_h1_test"
)
  throw new Error(
    "This integration check runs only against the local portal_admin_roster_h1_test database",
  );
const db = createDb(databaseUrl.href);
const config = readConfig({
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5173",
  OTP_SECRET: "01234567890123456789012345678901",
  CONNECT_SEALING_KEY: "test-only-connect-sealing-key".padEnd(40, "k"),
});
const mailer = {
  async sendCode() {},
  async sendNotice() {},
};
const app = createApp({ db, config, mailer });
const cookieName = sessionCookieName(config.PUBLIC_ORIGIN);
const hour = 3_600_000;

async function person(name: string, roles: string[]) {
  for (const key of roles)
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const user = await db.user.create({
    data: {
      username: `${name}-${randomUUID().slice(0, 8)}`,
      email: `${name}-${randomUUID().slice(0, 8)}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 24 * hour),
    },
  });
  return { user, cookie: `${cookieName}=${token}` };
}

// H-2 ---------------------------------------------------------------------------------------------
if (ADMIN_ROSTER_GENESIS !== "") {
  console.log("connect roster http: genesis is pinned in this build; the pre-pin check is skipped");
} else {
  const token = `${BRIDGE_TOKEN_PREFIX}${"r".repeat(43)}`;
  await db.bridgeCredential.create({
    data: {
      tokenHash: bridgeTokenDigest(token),
      prefix: token.slice(0, 12),
      scopes: ["roster:write"],
    },
  });
  const bridge = (body: unknown) =>
    app.request("/api/v1/connect-bridge/admin-roster", {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  const refusedPush = await bridge({ versions: [] });
  assert.equal(refusedPush.status, 409);
  assert.deepEqual(await refusedPush.json(), { error: "roster_not_pinned" });

  // The gate follows the credential check: a bridge without the scope is still refused as such.
  const noScope = `${BRIDGE_TOKEN_PREFIX}${"s".repeat(43)}`;
  await db.bridgeCredential.create({
    data: { tokenHash: bridgeTokenDigest(noScope), prefix: noScope.slice(0, 12), scopes: [] },
  });
  const unscoped = await app.request("/api/v1/connect-bridge/admin-roster", {
    method: "POST",
    headers: { authorization: `Bearer ${noScope}`, "content-type": "application/json" },
    body: JSON.stringify({ versions: [] }),
  });
  assert.equal(unscoped.status, 403);
  console.log("connect roster http: roster_not_pinned ok");
}

// L-1 ---------------------------------------------------------------------------------------------
// Legacy state: administrators are the people with the admin role (no genesis is pinned here).
setAdminRosterState({ status: "legacy" });
const alice = await person("alice", []);
const bob = await person("bob", []);
const admin = await person("admin", ["admin"]);
const read = (who: { cookie: string }, userId: string, admins: "0" | "1" = "0") =>
  app.request(`/api/v1/connect/trust-anchors?userId=${userId}&admins=${admins}`, {
    headers: { cookie: who.cookie },
  });

const own = await read(alice, alice.user.id);
assert.equal(own.status, 200, "a user reads their own key IDs");
assert.deepEqual(await own.json(), { keyIds: [] });

assert.equal(
  (await read(bob, alice.user.id)).status,
  403,
  "a user cannot read another user's keys",
);
assert.equal(
  (await read(bob, bob.user.id, "1")).status,
  403,
  "a user cannot read the administrators' keys",
);
assert.equal(
  (await read(alice, alice.user.id, "1")).status,
  403,
  "a user cannot read the administrators' keys",
);

const asAdmin = await read(admin, alice.user.id);
assert.equal(asAdmin.status, 200, "an administrator reads any user's key IDs");
assert.equal(
  (await read(admin, bob.user.id, "1")).status,
  200,
  "an administrator reads the administrators' keys",
);
console.log("connect roster http: trust-anchors rule ok");
await db.$disconnect();
