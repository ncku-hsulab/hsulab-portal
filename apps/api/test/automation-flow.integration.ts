import { isLocalTestHost } from "./support/local-db.ts";
import { freePort } from "./support/free-port.ts";
import assert from "node:assert/strict";
import { generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { createApp } from "../src/app.ts";
import { canonicalJson } from "../src/features/app-routes/gateway-config.ts";
import { keyIdOf } from "../src/features/automation/keys.ts";
import { intakeEvents } from "../src/features/connect-bridge/notify.ts";
import { createAccessTokenResolver } from "../src/features/cli-access/tokens.ts";
import { centralSessionBindings, createOidcProvider, createOidcServer } from "../src/idp/oidc.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Automation test accounts (2026-12-04): an administrator creates one with its public key, the
// CLI signs in with a signed challenge (no browser), every signature is audited and grouped for
// administrators, and one revocation ends it. Isolated local database only:
//   DATABASE_URL=…/portal_automation_test (127.0.0.1:<port>) node apps/api/test/automation-flow.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_automation_test";
const issuer = "https://portal.hsulab.test";
const port = await freePort();
const transportOrigin = `http://127.0.0.1:${port}`;
const portalResource = `${issuer}/api`;
const { privateKey: idKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
const config = readConfig({
  DATABASE_URL: databaseUrl.href,
  OTP_SECRET: randomBytes(32).toString("hex"),
  PUBLIC_ORIGIN: issuer,
  OIDC_ISSUER: issuer,
  OIDC_PORT: String(port),
  TRUST_PROXY: "true",
  TRUSTED_PROXY_IPS: "127.0.0.1",
  OIDC_STORAGE_KEY: randomBytes(32).toString("base64"),
  OIDC_COOKIE_KEYS: JSON.stringify([
    randomBytes(32).toString("hex"),
    randomBytes(32).toString("hex"),
  ]),
  OIDC_JWKS_JSON: JSON.stringify({ keys: [{ ...idKey.export({ format: "jwk" }), kid: "auto" }] }),
  OIDC_CLIENTS_JSON: "[]",
});
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "The automation database must be empty");
const sent: string[] = [];
const provider = createOidcProvider(config, db);
const server = createOidcServer(config, db, provider);
const api = createApp({
  db,
  config,
  mailer: {
    async sendCode(to) {
      sent.push(to);
    },
    async sendNotice(to) {
      sent.push(to);
    },
  },
  accessTokens: createAccessTokenResolver(provider, db, config, centralSessionBindings(config, db)),
});
await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));

const b64url = (bytes: Buffer | Uint8Array) => Buffer.from(bytes).toString("base64url");
// The admin role exists already (migrations create it: the lab's apps belong to it).
for (const key of ["member", "admin"])
  await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });

/** A person administrator with a cookie session verified `verifiedAgoMs` ago. */
async function adminCookie(name: string, verifiedAgoMs: number) {
  const user = await db.user.create({
    data: {
      username: name,
      email: `${name}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      // IT notifications (automation accounts) reach only administrators with the switch on.
      itNotifications: true,
      roles: { create: [{ role: { connect: { key: "admin" } } }] },
    },
  });
  const token = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      verifiedAt: new Date(Date.now() - verifiedAgoMs),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  return { user, cookie: `${sessionCookieName(issuer)}=${token}` };
}
const admin = await adminCookie("lead", 0);
const stale = await adminCookie("stale", 3_600_000);

const call = (
  path: string,
  init: { method?: string; body?: unknown; cookie?: string; bearer?: string },
) =>
  api.request(path, {
    method: init.method ?? "GET",
    headers: {
      origin: issuer,
      "content-type": "application/json",
      ...(init.cookie ? { cookie: init.cookie } : {}),
      ...(init.bearer ? { authorization: `Bearer ${init.bearer}` } : {}),
    },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });

async function oidc(path: string, body: Record<string, string>) {
  return fetch(`${transportOrigin}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      "x-forwarded-proto": "https",
      "x-forwarded-host": new URL(issuer).host,
    },
    body: new URLSearchParams({ client_id: "hsulab-cli", ...body }),
  });
}

function keyPair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = Buffer.from(publicKey.export({ format: "jwk" }).x!, "base64url");
  return { raw, encoded: b64url(raw), keyId: keyIdOf(raw), privateKey };
}
const key = keyPair();

/** What `hsulab auth login` does with HSULAB_AUTOMATION_KEY: challenge, sign, token grant. */
async function signIn(
  username: string,
  signer: { keyId: string; privateKey: KeyObject },
  tamper: (doc: Record<string, string>) => void = () => {},
) {
  const challenge = (await (
    await call("/api/v1/cli/automation/challenge", {
      method: "POST",
      body: { username, keyId: signer.keyId },
    })
  ).json()) as { challengeId: string; challenge: string };
  const doc: Record<string, string> = {
    type: "hsulab.automation-login/1",
    origin: issuer,
    username,
    keyId: signer.keyId,
    challenge: challenge.challenge,
    issuedAt: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
  };
  tamper(doc);
  const bytes = Buffer.from(canonicalJson(doc), "utf8");
  const response = await oidc("/token", {
    grant_type: "urn:hsulab:params:oauth:grant-type:automation-key",
    challenge_id: challenge.challengeId,
    assertion: b64url(bytes),
    signature: b64url(sign(null, bytes, signer.privateKey)),
    resource: portalResource,
    scope: "openid offline_access",
  });
  return { response, challengeId: challenge.challengeId, bytes };
}

try {
  // ── creation: a person administrator with a recent 確認是你本人 ──
  const create = (body: Record<string, unknown>, cookie = admin.cookie) =>
    call("/api/v1/admin/automation-accounts", { method: "POST", body, cookie });
  const base = {
    username: "e2e-bot",
    displayName: "E2E 測試",
    publicKey: key.encoded,
    keyLabel: "Mac",
  };
  assert.equal((await create(base, stale.cookie)).status, 403, "step-up required");
  const asAdmin = await create({ ...base, roles: ["member", "admin"] });
  assert.equal(asAdmin.status, 409);
  assert.deepEqual(await asAdmin.json(), { error: "automation_admin_not_allowed" });
  assert.equal((await create({ ...base, publicKey: "A".repeat(42) })).status, 400);
  const created = await create(base);
  assert.equal(created.status, 201, await created.clone().text());
  const bot = (await created.json()) as Record<string, unknown> & { id: string };
  assert.equal(bot.kind, "AUTOMATION");
  assert.equal(bot.status, "ACTIVE");
  assert.equal(bot.email, "e2e-bot@automation.invalid");
  assert.deepEqual(bot.roles, ["member"]);
  assert.equal((await create({ ...base, username: "other-bot" })).status, 409, "key in use");
  // The other administrator is told; the one who created it is not.
  assert.equal(
    await db.notification.count({
      where: { topic: "membership.automation_created", recipientId: stale.user.id },
    }),
    1,
  );
  assert.equal(
    await db.notification.count({
      where: { topic: "membership.automation_created", recipientId: admin.user.id },
    }),
    0,
  );

  // ── challenge: the same shape for an unknown account ──
  const decoy = await call("/api/v1/cli/automation/challenge", {
    method: "POST",
    body: { username: "nobody", keyId: key.keyId },
  });
  assert.equal(decoy.status, 200);
  assert.deepEqual(Object.keys((await decoy.json()) as object).sort(), [
    "challenge",
    "challengeId",
    "expiresAt",
  ]);
  assert.equal(await db.automationChallenge.count(), 0);

  // ── refusals: wrong key, tampered document, replay ──
  const wrong = keyPair();
  const forged = await signIn("e2e-bot", { keyId: key.keyId, privateKey: wrong.privateKey });
  assert.equal(forged.response.status, 400);
  assert.equal(((await forged.response.json()) as { error: string }).error, "invalid_grant");
  const otherOrigin = await signIn("e2e-bot", key, (doc) => {
    doc.origin = "https://evil.test";
  });
  assert.equal(otherOrigin.response.status, 400);
  const old = await signIn("e2e-bot", key, (doc) => {
    doc.issuedAt = "2026-01-01T00:00:00Z";
  });
  assert.equal(old.response.status, 400);
  assert.equal(
    await db.auditEvent.count({ where: { action: "automation.sign_in", outcome: "failure" } }),
    3,
  );

  // ── sign-in: tokens like any CLI login, a 12-hour session with a fresh verification time ──
  const good = await signIn("e2e-bot", key);
  assert.equal(good.response.status, 200, await good.response.clone().text());
  const tokens = (await good.response.json()) as { access_token: string; refresh_token: string };
  assert.ok(tokens.access_token && tokens.refresh_token);
  const replay = await oidc("/token", {
    grant_type: "urn:hsulab:params:oauth:grant-type:automation-key",
    challenge_id: good.challengeId,
    assertion: b64url(good.bytes),
    signature: b64url(sign(null, good.bytes, key.privateKey)),
    resource: portalResource,
  });
  assert.equal(replay.status, 400, "a challenge is used once");
  const session = await db.session.findFirstOrThrow({
    where: { userId: bot.id, revokedAt: null },
  });
  assert.equal(session.authMethod, "AUTOMATION_KEY");
  const hours = (session.expiresAt.getTime() - Date.now()) / 3_600_000;
  assert.ok(hours > 11.9 && hours <= 12, `12-hour session, got ${hours}`);
  assert.ok(Date.now() - session.verifiedAt.getTime() < 60_000);
  assert.equal(
    await db.notification.count({
      where: { topic: "membership.automation_signed_in", recipientId: admin.user.id },
    }),
    1,
  );

  const me = await call("/api/v1/me", { bearer: tokens.access_token });
  assert.equal(me.status, 200, await me.clone().text());
  assert.equal(((await me.json()) as { username: string }).username, "e2e-bot");
  // Never a person's sign-in methods, never a browser session.
  for (const path of ["/api/v1/me/passkeys/options", "/api/v1/me/mfa/totp/setup"]) {
    const refused = await call(path, { method: "POST", body: {}, bearer: tokens.access_token });
    assert.equal(refused.status, 403, path);
    assert.deepEqual(await refused.json(), { error: "automation_account" });
  }
  const cookieToken = sessionToken();
  await db.session.create({
    data: {
      userId: bot.id,
      tokenHash: sessionDigest(cookieToken),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  assert.equal(
    (await call("/api/v1/me", { cookie: `${sessionCookieName(issuer)}=${cookieToken}` })).status,
    401,
  );

  // Refresh works like any CLI sign-in.
  const refreshed = await oidc("/token", {
    grant_type: "refresh_token",
    refresh_token: tokens.refresh_token,
    resource: portalResource,
  });
  assert.equal(refreshed.status, 200, await refreshed.clone().text());
  const renewed = (await refreshed.json()) as { access_token: string; refresh_token: string };

  // An automation account can never be an administrator, even with explicit confirmation.
  const promote = await call(`/api/v1/admin/users/${bot.id}`, {
    method: "PATCH",
    body: { roles: ["member", "admin"], expectedRoles: ["member"] },
    cookie: admin.cookie,
  });
  assert.equal(promote.status, 409);
  assert.deepEqual(await promote.json(), { error: "automation_admin_not_allowed" });
  const promoted = await call(`/api/v1/admin/users/${bot.id}`, {
    method: "PATCH",
    body: { roles: ["member", "admin"], expectedRoles: ["member"], confirmAdmin: true },
    cookie: admin.cookie,
  });
  assert.equal(promoted.status, 409, await promoted.clone().text());
  assert.deepEqual(await promoted.json(), { error: "automation_admin_not_allowed" });
  const again = await signIn("e2e-bot", key);
  assert.equal(again.response.status, 200);
  const botTokens = (await again.response.json()) as { access_token: string };
  const nested = await call("/api/v1/admin/automation-accounts", {
    method: "POST",
    body: { ...base, username: "nested-bot", publicKey: keyPair().encoded },
    bearer: botTokens.access_token,
  });
  assert.equal(nested.status, 403, "an automation account never creates another");

  // ── signatures from Connect: one audit row each, one admin notice per hour with a count ──
  const now = new Date();
  const event = (n: number) => ({
    id: `connect.automation_signed:${b64url(randomBytes(32))}`,
    topic: "connect.automation_signed",
    recipient: bot.id,
    data: { documentKind: "hsulab.machine-policy/1", deviceLabel: "e2e", machineName: `m${n}` },
  });
  const intake = await db.$transaction((tx) =>
    intakeEvents(
      tx,
      { connectOrigin: "https://connect.hsulab.test", secret: "x".repeat(32) },
      [event(1), event(2), event(3)],
      now,
    ),
  );
  assert.equal(intake.accepted.length, 3, JSON.stringify(intake));
  assert.equal(await db.auditEvent.count({ where: { action: "connect.automation_signed" } }), 3);
  const notices = await db.notification.findMany({
    where: { topic: "membership.automation_signed", recipientId: admin.user.id },
  });
  assert.equal(notices.length, 1);
  assert.equal((notices[0]!.data as { count: number }).count, 3);
  const person = await db.$transaction((tx) =>
    intakeEvents(tx, { connectOrigin: "https://connect.hsulab.test", secret: "x".repeat(32) }, [
      { ...event(4), recipient: admin.user.id },
    ]),
  );
  assert.equal(person.dropped[0]?.reason, "unknown_recipient", "only automation accounts");

  // ── revocation: one step ends the key, every session and refresh ──
  const revoked = await call(`/api/v1/admin/automation-accounts/${bot.id}/revoke`, {
    method: "POST",
    cookie: admin.cookie,
  });
  assert.equal(revoked.status, 200, await revoked.clone().text());
  assert.equal(((await revoked.json()) as { status: string }).status, "DISABLED");
  assert.equal(await db.automationKey.count({ where: { userId: bot.id, revokedAt: null } }), 0);
  assert.equal(await db.session.count({ where: { userId: bot.id, revokedAt: null } }), 0);
  assert.equal((await call("/api/v1/me", { bearer: botTokens.access_token })).status, 401);
  const dead = await oidc("/token", {
    grant_type: "refresh_token",
    refresh_token: renewed.refresh_token,
    resource: portalResource,
  });
  assert.equal(dead.status, 400);
  assert.equal((await signIn("e2e-bot", key)).response.status, 400);
  const reactivate = await call(`/api/v1/admin/users/${bot.id}`, {
    method: "PATCH",
    body: { status: "ACTIVE" },
    cookie: admin.cookie,
  });
  assert.equal(reactivate.status, 400, "a revoked automation account stays revoked");
  assert.equal(
    await db.auditEvent.count({ where: { action: "automation.revoke", targetId: bot.id } }),
    1,
  );

  // No mail ever reached an .invalid address.
  assert.ok(!sent.some((to) => to.endsWith(".invalid")), sent.join(","));
  console.log(
    "Automation accounts: step-up creation, admin confirm, key sign-in grant with 12-hour sessions, no person methods or cookies, grouped signature notices, one-step revocation.",
  );
} finally {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await db.$disconnect();
}
