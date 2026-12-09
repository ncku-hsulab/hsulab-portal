import { isLocalTestHost } from "./support/local-db.ts";
// Setting up a new factor from a recovery sign-in: a lost authenticator (recovery code sign-in, then a
// replacement authenticator), and an administrator's MFA reset (sign-in, then a new factor). Ordinary
// email sessions keep the high-risk rule. Run: node --env-file=.env.local apps/api/test/recovery-setup.integration.ts
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { Secret, TOTP } from "otpauth";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_recovery_setup_test";
const config = readConfig({
  ...process.env,
  DATABASE_URL: databaseUrl.href,
  PUBLIC_ORIGIN: "http://localhost:5174",
  MFA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
});
const origin = "http://localhost:5174";
const db = createDb(databaseUrl.href);
assert.equal(
  await db.user.count(),
  0,
  "Recovery-setup integration needs an empty isolated database",
);

const sent: string[] = [];
const mailer = {
  async sendCode(_to: string, code: string) {
    sent.push(code);
  },
  async sendNotice() {},
};
const app = createApp({ db, config, mailer, oauthProviders: new Map() });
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

/** A user with a fully signed-in session by a Passkey (a strong factor), as the setup starts from. */
async function member(name: string, role?: "admin") {
  const user = await db.user.create({
    data: {
      username: `rs-${name}-${suffix}`,
      email: `rs-${name}-${suffix}@hsulab.test`,
      displayName: `Recovery ${name}`,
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
      authMethod: "PASSKEY",
      factor: "PASSKEY",
      verifiedAt: new Date(),
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  return { user, cookie: `${sessionCookie}=${token}` };
}

/** Email first factor; returns the response that either holds a session or asks for the second step. */
async function emailFirstFactor(identity: string) {
  await db.emailChallenge.deleteMany({ where: { user: { email: identity } } });
  await post("/api/v1/auth/email/start", "", { identity });
  const code = sent.at(-1)!;
  return post("/api/v1/auth/email/verify", "", { identity, code });
}

/** Sets up and confirms a TOTP for a user, returning the secret and the recovery codes. */
async function enrollTotp(cookie: string) {
  const setup = await post("/api/v1/me/mfa/totp/setup", cookie);
  assert.equal(setup.status, 200);
  const { secret } = (await setup.json()) as { secret: string };
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  const confirm = await post("/api/v1/me/mfa/totp/confirm", cookie, { code: totp.generate() });
  assert.equal(confirm.status, 200);
  const { codes } = (await confirm.json()) as { codes: string[] };
  return { totp, codes };
}

try {
  // ── Lost authenticator: recovery code sign-in, then a replacement authenticator ──
  const alice = await member("alice");
  const first = await enrollTotp(alice.cookie);

  // Sign-in with a recovery code instead of the lost authenticator's code.
  const mfa = await emailFirstFactor(alice.user.email);
  assert.equal(mfa.status, 202, "A confirmed authenticator asks for a second step");
  const mfaCookie = `hsulab_mfa=${cookieOf(mfa, "hsulab_mfa")}`;
  const recovered = await post("/api/v1/auth/mfa/verify", mfaCookie, {
    recoveryCode: first.codes[0]!,
  });
  assert.equal(recovered.status, 200);
  const recoveryCookie = `${sessionCookie}=${cookieOf(recovered, sessionCookie)}`;

  // The confirmed authenticator is still on the account: setup keeps its 409 answer.
  assert.equal((await post("/api/v1/me/mfa/totp/setup", recoveryCookie)).status, 409);

  // Replacing it: disable (allowed from the recovery sign-in), then set up and confirm the new one.
  assert.equal((await post("/api/v1/me/mfa/totp/disable", recoveryCookie)).status, 200);
  assert.equal(await db.totpCredential.count({ where: { userId: alice.user.id } }), 0);
  const replacement = await enrollTotp(recoveryCookie);

  // The new authenticator signs in on its own, with the email first factor and a code from it.
  const next = await emailFirstFactor(alice.user.email);
  assert.equal(next.status, 202);
  const nextMfa = `hsulab_mfa=${cookieOf(next, "hsulab_mfa")}`;
  const signedIn = await post("/api/v1/auth/mfa/verify", nextMfa, {
    code: replacement.totp.generate({ timestamp: Date.now() + 30_000 }),
  });
  assert.equal(signedIn.status, 200, "The replacement authenticator signs in");

  // ── Administrator reset: sign-in, then a new factor from the recovery session ──
  const admin = await member("admin", "admin");
  const bob = await member("bob");
  await enrollTotp(bob.cookie);
  const reset = await post(`/api/v1/admin/users/${bob.user.id}/mfa/reset`, admin.cookie, {
    reason: "Lost device",
  });
  assert.equal(reset.status, 200);
  // The reset removed the authenticator: the email first factor now signs in directly.
  const bobSignIn = await emailFirstFactor(bob.user.email);
  assert.equal(bobSignIn.status, 200, "After a reset there is no second step");
  const bobCookie = `${sessionCookie}=${cookieOf(bobSignIn, sessionCookie)}`;
  const me = (await (
    await app.request("/api/v1/me", { headers: { cookie: bobCookie } })
  ).json()) as {
    recoveryRequired: boolean;
  };
  assert.equal(me.recoveryRequired, true);
  // A new authenticator and a new Passkey can both be set up from that session.
  const bobTotp = await enrollTotp(bobCookie);
  assert.ok(bobTotp.codes.length > 0);
  assert.equal((await post("/api/v1/me/passkeys/options", bobCookie)).status, 200);

  // ── Boundary: an ordinary email session with a Passkey on the account may not set up a factor ──
  const carol = await member("carol");
  await db.session.updateMany({
    where: { userId: carol.user.id },
    data: { factor: "EMAIL", authMethod: "EMAIL" },
  });
  await db.passkeyCredential.create({
    data: {
      userId: carol.user.id,
      credentialId: `cred-${suffix}`,
      publicKey: Buffer.from("key"),
      counter: 0,
      transports: [],
      deviceType: "singleDevice",
      backedUp: false,
    },
  });
  const carolSignIn = await emailFirstFactor(carol.user.email);
  assert.equal(carolSignIn.status, 200);
  const carolCookie = `${sessionCookie}=${cookieOf(carolSignIn, sessionCookie)}`;
  const refused = await post("/api/v1/me/mfa/totp/setup", carolCookie);
  assert.equal(refused.status, 403);
  assert.equal(((await refused.json()) as { error: string }).error, "strong_factor_required");

  // ── First run: a brand-new account with no factors signs in with email and sets up a Passkey at once ──
  const dana = await member("dana");
  await db.session.deleteMany({ where: { userId: dana.user.id } });
  const danaSignIn = await emailFirstFactor(dana.user.email);
  assert.equal(danaSignIn.status, 200, "No factors: the email sign-in is complete, no second step");
  const danaCookie = `${sessionCookie}=${cookieOf(danaSignIn, sessionCookie)}`;
  assert.equal(
    (await post("/api/v1/me/passkeys/options", danaCookie)).status,
    200,
    "The account has no strong factor, so the email sign-in may set up its first Passkey",
  );
  assert.equal((await post("/api/v1/me/mfa/totp/setup", danaCookie)).status, 200);

  // A GitHub or Discord sign-in without two-factor is the strongest factor an account without one has.
  const erin = await member("erin");
  await db.session.updateMany({
    where: { userId: erin.user.id },
    data: { factor: "OAUTH", authMethod: "GITHUB" },
  });
  assert.equal(
    (await post("/api/v1/me/passkeys/options", erin.cookie)).status,
    200,
    "An OAuth sign-in with no strong factor on the account may set up a Passkey",
  );
  await db.passkeyCredential.create({
    data: {
      userId: erin.user.id,
      credentialId: `cred-erin-${suffix}`,
      publicKey: Buffer.from("key"),
      counter: 0,
      transports: [],
      deviceType: "singleDevice",
      backedUp: false,
    },
  });
  assert.equal(
    (await post("/api/v1/me/passkeys/options", erin.cookie)).status,
    403,
    "With a Passkey on the account, the weaker OAuth sign-in may not add another",
  );

  console.log(
    "Recovery setup passed: lost authenticator replacement, administrator reset setup, and the ordinary-session boundary",
  );
} finally {
  await db.passkeyCredential.deleteMany({ where: { userId: { in: users } } });
  await db.session.deleteMany({ where: { userId: { in: users } } });
  await db.user.deleteMany({ where: { id: { in: users } } });
  await db.$disconnect();
}
