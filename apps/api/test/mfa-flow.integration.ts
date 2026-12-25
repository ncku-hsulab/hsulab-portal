import { isLocalTestHost } from "./support/local-db.ts";
// Authenticator (TOTP), recovery codes and the second sign-in step, against the local test
// database. Run: node --env-file=.env.local apps/api/test/mfa-flow.integration.ts
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { createApp } from "../src/app.ts";
import { createEmailChannel } from "../src/features/notifications/channels.ts";
import { deliverNotifications } from "../src/features/notifications/delivery.ts";
import type { OAuthProvider, ProviderKey } from "../src/features/auth/oauth.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
if (databaseUrl.pathname !== "/portal_mfa_flow_test")
  throw new Error("Use the dedicated portal_mfa_flow_test database");
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
});
const origin = "http://localhost:5174";
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "MFA integration requires an empty isolated user database");
const oauthStateHashes: string[] = [];
const sent: string[] = [];
const notices: string[] = [];
const githubId = `8${Date.now()}`;
const fakeGitHub: OAuthProvider = {
  key: "github",
  async authorizationUrl(state) {
    return new URL(`https://github.test/authorize?state=${state}`);
  },
  async profileFromCallback() {
    return { id: githubId, username: "mfa-gh", twoFactor: false };
  },
};
const mailer = {
  async sendCode(_to: string, code: string) {
    sent.push(code);
  },
  async sendNotice(to: string) {
    notices.push(to);
  },
};
// Security notices go through the notification outbox; a pass delivers them to this mailer.
const mailConfig = {
  ...config,
  SMTP_URL: "smtp://mail.hsulab.test",
  MAIL_FROM: "portal@hsulab.test",
};
const deliverMail = () =>
  deliverNotifications(db, {
    origin,
    channels: {
      EMAIL: createEmailChannel(mailConfig, mailer),
      PUSH: { respectsQuietHours: true, send: async () => ({ status: "gone", code: "no_device" }) },
    },
  });
const app = createApp({
  db,
  config,
  mailer,
  oauthProviders: new Map<ProviderKey, OAuthProvider>([["github", fakeGitHub]]),
});

const sessionCookie = sessionCookieName(config.PUBLIC_ORIGIN);
const suffix = randomUUID().slice(0, 8);
const users: string[] = [];
const cookieOf = (response: Response, name: string) =>
  new RegExp(`${name}=([^;]+)`).exec(response.headers.get("set-cookie") ?? "")?.[1];
const post = (path: string, cookie: string, body?: object) =>
  app.request(path, {
    method: "POST",
    headers: { origin, cookie, ...(body ? { "content-type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });

async function member(name: string, role?: "admin") {
  const user = await db.user.create({
    data: {
      username: `mfa-${name}-${suffix}`,
      email: `mfa-${name}-${suffix}@hsulab.test`,
      displayName: `MFA ${name}`,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      ...(role
        ? {
            roles: {
              create: {
                role: {
                  connectOrCreate: { where: { key: role }, create: { key: role, label: role } },
                },
              },
            },
          }
        : {}),
    },
  });
  users.push(user.id);
  const token = sessionToken();
  await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return { user, cookie: `${sessionCookie}=${token}` };
}

/** Email sign-in up to the point where the portal asks for the second step. */
async function emailFirstFactor(identity: string) {
  await db.emailChallenge.deleteMany({ where: { user: { email: identity } } });
  await post("/api/v1/auth/email/start", "", { identity });
  const code = sent.at(-1)!;
  return post("/api/v1/auth/email/verify", "", { identity, code });
}

try {
  const alice = await member("alice");
  const admin = await member("admin", "admin");

  // Setup: a seed, then a first code confirms it and returns ten recovery codes once.
  const setup = await post("/api/v1/me/mfa/totp/setup", alice.cookie);
  assert.equal(setup.status, 200);
  const { secret, uri } = (await setup.json()) as { secret: string; uri: string };
  assert.match(uri, /^otpauth:\/\/totp\//);
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  const wrongConfirm = await post("/api/v1/me/mfa/totp/confirm", alice.cookie, { code: "000000" });
  assert.equal(wrongConfirm.status, 400);
  const confirm = await post("/api/v1/me/mfa/totp/confirm", alice.cookie, {
    code: totp.generate(),
  });
  assert.equal(confirm.status, 200);
  const { codes } = (await confirm.json()) as { codes: string[] };
  assert.equal(codes.length, 10);
  const stored = await db.totpCredential.findUniqueOrThrow({ where: { userId: alice.user.id } });
  assert.equal(stored.secretCiphertext.includes(secret), false);
  assert.ok(stored.lastUsedStep !== null);
  const confirmedCode = totp.generate({ timestamp: stored.lastUsedStep * 30_000 });
  const next = totp.generate({ timestamp: (stored.lastUsedStep + 1) * 30_000 });

  // Session insertion failure must preserve both the recovery code and pending challenge.
  const failedFirst = await emailFirstFactor(alice.user.email);
  assert.equal(failedFirst.status, 202);
  const failedToken = cookieOf(failedFirst, "hsulab_mfa");
  assert.ok(failedToken);
  const failedCookie = `hsulab_mfa=${failedToken}`;
  await db.$executeRaw`ALTER TABLE "Session" ADD CONSTRAINT mfa_flow_test_failure CHECK ("authMethod" <> 'EMAIL') NOT VALID`;
  try {
    for (const body of [{ recoveryCode: codes[9]! }, { code: next }]) {
      const failed = await post("/api/v1/auth/mfa/verify", failedCookie, body);
      assert.equal(failed.status, 500);
      assert.equal(cookieOf(failed, sessionCookie), undefined);
      assert.equal(
        await db.recoveryCode.count({ where: { userId: alice.user.id, usedAt: null } }),
        10,
      );
      assert.equal(
        (await db.totpCredential.findUniqueOrThrow({ where: { userId: alice.user.id } }))
          .lastUsedStep,
        stored.lastUsedStep,
      );
      assert.equal(
        (
          await db.mfaChallenge.findUniqueOrThrow({
            where: { tokenHash: sessionDigest(failedToken) },
          })
        ).consumedAt,
        null,
      );
    }
  } finally {
    await db.$executeRaw`ALTER TABLE "Session" DROP CONSTRAINT IF EXISTS mfa_flow_test_failure`;
  }
  const retried = await post("/api/v1/auth/mfa/verify", failedCookie, { recoveryCode: codes[9]! });
  assert.equal(retried.status, 200);
  assert.ok(cookieOf(retried, sessionCookie));

  // Email sign-in now stops for the second step: no session cookie yet.
  const first = await emailFirstFactor(alice.user.email);
  assert.equal(first.status, 202);
  assert.equal(cookieOf(first, sessionCookie), undefined);
  const mfaCookie = `hsulab_mfa=${cookieOf(first, "hsulab_mfa")}`;

  // The code used for confirmation cannot be reused; a code from the next step works.
  const replay = await post("/api/v1/auth/mfa/verify", mfaCookie, { code: confirmedCode });
  assert.equal(replay.status, 401);
  const verified = await post("/api/v1/auth/mfa/verify", mfaCookie, { code: next });
  assert.equal(verified.status, 200);
  assert.ok(cookieOf(verified, sessionCookie));
  // The challenge is spent.
  const again = await post("/api/v1/auth/mfa/verify", mfaCookie, { code: next });
  assert.equal(again.status, 401);

  // A recovery code works once, in any case and spacing. Email has a 60-second resend limit,
  // so GitHub provides the next first factors.
  await db.externalIdentity.create({
    data: {
      userId: alice.user.id,
      provider: "GITHUB",
      providerUserId: githubId,
      username: "mfa-gh",
    },
  });
  const githubLogin = async () => {
    const start = await post("/api/v1/auth/oauth/github/start", "", { purpose: "login" });
    const state = new URL(((await start.json()) as { url: string }).url).searchParams.get("state");
    assert.ok(state);
    oauthStateHashes.push(sessionDigest(state));
    const stateCookie = cookieOf(start, "hsulab_oauth");
    return app.request(`/api/v1/auth/oauth/github/callback?code=x&state=${state}`, {
      headers: { cookie: `hsulab_oauth=${stateCookie}` },
    });
  };
  const viaGitHub = await githubLogin();
  assert.equal(new URL(viaGitHub.headers.get("location")!).searchParams.get("mfa"), "required");
  assert.equal(cookieOf(viaGitHub, sessionCookie), undefined);
  const githubMfa = `hsulab_mfa=${cookieOf(viaGitHub, "hsulab_mfa")}`;
  const recovered = await post("/api/v1/auth/mfa/verify", githubMfa, {
    recoveryCode: codes[0]!.toUpperCase().replace("-", " "),
  });
  assert.equal(recovered.status, 200);
  const reused = await githubLogin();
  const reusedMfa = `hsulab_mfa=${cookieOf(reused, "hsulab_mfa")}`;
  const reuse = await post("/api/v1/auth/mfa/verify", reusedMfa, { recoveryCode: codes[0]! });
  assert.equal(reuse.status, 401);

  // Five wrong attempts lock that pending sign-in.
  for (let attempt = 0; attempt < 4; attempt++)
    assert.equal(
      (await post("/api/v1/auth/mfa/verify", reusedMfa, { code: "000000" })).status,
      401,
    );
  const locked = await post("/api/v1/auth/mfa/verify", reusedMfa, { recoveryCode: codes[1]! });
  assert.equal(locked.status, 429);

  const concurrentLogin = await githubLogin();
  const concurrentCookie = `hsulab_mfa=${cookieOf(concurrentLogin, "hsulab_mfa")}`;
  const sessionsBefore = await db.session.count({ where: { userId: alice.user.id } });
  const concurrent = await Promise.all(
    [7, 8].map((index) =>
      post("/api/v1/auth/mfa/verify", concurrentCookie, { recoveryCode: codes[index]! }),
    ),
  );
  assert.equal(concurrent.filter((response) => response.status === 200).length, 1);
  assert.ok(concurrent.every((response) => [200, 401, 429].includes(response.status)));
  assert.equal(await db.session.count({ where: { userId: alice.user.id } }), sessionsBefore + 1);
  assert.equal(await db.recoveryCode.count({ where: { userId: alice.user.id, usedAt: null } }), 7);

  const status = await app.request("/api/v1/me/mfa", { headers: { cookie: alice.cookie } });
  assert.deepEqual(
    { ...((await status.json()) as object), confirmedAt: undefined },
    { available: true, totpEnabled: true, confirmedAt: undefined, recoveryCodesRemaining: 7 },
  );

  // An administrator resets it: authenticator and codes gone, every session ended, notice sent.
  // Email is opt-in; alice and the unverified member below opted in for security notices.
  await db.notificationPreference.create({
    data: { userId: alice.user.id, category: "security", channel: "EMAIL", enabled: true },
  });
  const view = await app.request(`/api/v1/admin/users/${alice.user.id}/security`, {
    headers: { cookie: admin.cookie },
  });
  assert.equal(((await view.json()) as { totpEnabled: boolean }).totpEnabled, true);
  // An old verification is not enough: the administrator verifies again first.
  await db.session.updateMany({
    where: { userId: admin.user.id },
    data: { verifiedAt: new Date(Date.now() - 60 * 60_000) },
  });
  const stale = await post(`/api/v1/admin/users/${alice.user.id}/mfa/reset`, admin.cookie, {
    reason: "遺失手機",
  });
  assert.equal(stale.status, 403);
  assert.deepEqual(await stale.json(), { error: "recent_login_required" });
  await db.session.updateMany({
    where: { userId: admin.user.id },
    data: { verifiedAt: new Date() },
  });
  const reset = await post(`/api/v1/admin/users/${alice.user.id}/mfa/reset`, admin.cookie, {
    reason: "遺失手機",
  });
  assert.equal(reset.status, 200);
  assert.equal(await db.totpCredential.count({ where: { userId: alice.user.id } }), 0);
  assert.equal(await db.session.count({ where: { userId: alice.user.id, revokedAt: null } }), 0);
  assert.equal(notices.length, 0, "nothing is mailed inside the reset transaction");
  await deliverMail();
  assert.ok(notices.includes(alice.user.email));
  assert.ok(
    await db.notification.count({
      where: {
        recipientId: alice.user.id,
        topic: "security.mfa_changed",
        data: { path: ["change"], equals: "admin_reset" },
      },
    }),
  );
  const forbidden = await post(`/api/v1/admin/users/${admin.user.id}/mfa/reset`, alice.cookie, {
    reason: "no",
  });
  assert.equal(forbidden.status, 401);

  // A stored but unverified address must never receive an account security notice.
  const unverified = await member("unverified");
  await db.user.update({ where: { id: unverified.user.id }, data: { emailVerifiedAt: null } });
  await db.notificationPreference.create({
    data: { userId: unverified.user.id, category: "security", channel: "EMAIL", enabled: true },
  });
  const withoutNotice = await post(
    `/api/v1/admin/users/${unverified.user.id}/mfa/reset`,
    admin.cookie,
    { reason: "未驗證通知地址" },
  );
  assert.equal(withoutNotice.status, 200);
  await deliverMail();
  assert.ok(!notices.includes(unverified.user.email));
  assert.equal(
    (
      await db.notificationDelivery.findFirstOrThrow({
        where: { channel: "EMAIL", notification: { recipientId: unverified.user.id } },
      })
    ).errorCode,
    "no_address",
  );
  assert.equal(
    await db.session.count({ where: { userId: unverified.user.id, revokedAt: null } }),
    0,
  );
  assert.ok(
    await db.auditEvent.findFirst({
      where: { actorId: admin.user.id, targetId: unverified.user.id, action: "admin.mfa.reset" },
    }),
  );

  // Switching the first factor must not escape required re-enrollment.
  const plain = await githubLogin();
  assert.ok(cookieOf(plain, sessionCookie));
  const recoveryCookie = `${sessionCookie}=${cookieOf(plain, sessionCookie)}`;
  const recoveryMe = await app.request("/api/v1/me", { headers: { cookie: recoveryCookie } });
  assert.equal(((await recoveryMe.json()) as { recoveryRequired: boolean }).recoveryRequired, true);
  assert.equal(
    (await app.request("/api/v1/me/sessions", { headers: { cookie: recoveryCookie } })).status,
    401,
  );

  console.log(
    "MFA flow passed: setup, confirm, rollback, retry, replay, concurrent recovery, lockout, admin reset",
  );
} finally {
  await db.auditEvent.deleteMany({ where: { actorId: { in: users } } });
  await db.oAuthState.deleteMany({ where: { stateHash: { in: oauthStateHashes } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
}
