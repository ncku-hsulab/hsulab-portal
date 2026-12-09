import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { nasUsername } from "../src/features/nas/accounts.ts";
import { nasDesired, planNasWork } from "../src/features/nas/sync.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

// Run: DATABASE_URL=… OTP_SECRET=… PUBLIC_ORIGIN=http://localhost:5174 \
//   node apps/api/test/email-change.integration.ts
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_email_change_test";
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
assert.equal(await db.user.count(), 0, "Email change needs an empty isolated user database");

const origin = new URL(config.PUBLIC_ORIGIN).origin;
type Mail = { to: string; subject: string; text: string };
const mail: Mail[] = [];
let failNext = false;
const app = createApp({
  db,
  config,
  mailer: {
    async sendCode(to: string, code: string) {
      mail.push({ to, subject: "code", text: code });
    },
    async sendNotice(to: string, subject: string, text: string) {
      if (failNext) {
        failNext = false;
        throw new Error("mail down");
      }
      mail.push({ to, subject, text });
    },
  },
});
const lastTo = (to: string) => mail.filter((item) => item.to === to).at(-1);
const codeIn = (item: Mail | undefined) => /驗證碼：(\d{8})/.exec(item?.text ?? "")?.[1];
const tokenIn = (item: Mail | undefined) =>
  /\/email-change#([A-Za-z0-9_-]{43})/.exec(item?.text ?? "")?.[1];

const suffix = randomUUID().slice(0, 8);
async function person(name: string, options: { admin?: boolean; recent?: boolean } = {}) {
  const roles = options.admin ? ["admin", "member"] : ["member"];
  for (const key of roles)
    await db.role.upsert({ where: { key }, create: { key, label: key }, update: {} });
  const user = await db.user.create({
    data: {
      username: `${name}-${suffix}`,
      email: `${name}-${suffix}@hsulab.test`,
      displayName: name,
      status: "ACTIVE",
      emailVerifiedAt: new Date(),
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "EMAIL",
      factor: "PASSKEY",
      verifiedAt: options.recent ? new Date() : new Date(Date.now() - 3_600_000),
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  const cookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;
  return { ...user, cookie, sessionId: session.id };
}
const call = (path: string, body?: unknown, cookie?: string) =>
  app.request(`/api/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      origin,
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
/** Lets the next request skip the one-minute cooldown between sends. */
const pastCooldown = (userId: string) =>
  db.emailChange.updateMany({
    where: { userId },
    data: { createdAt: new Date(Date.now() - 120_000) },
  });

const owner = await person("owner");
const neighbour = await person("neighbour");
const admin = await person("admin", { admin: true, recent: true });
const target = await person("target");

try {
  const oldEmail = owner.email;
  const newEmail = `owner-new-${suffix}@hsulab.test`;

  // A NAS account that DSM already matches: only the email can make it stale.
  await db.user.update({
    where: { id: owner.id },
    data: { nasTier: "MEMBER", nasAccessUpdatedAt: new Date() },
  });
  await db.nasAccount.create({
    data: {
      userId: owner.id,
      username: nasUsername(config, owner.id, owner.username),
      nasUid: 1100,
      tier: "MEMBER",
      status: "ACTIVE",
      appliedEmail: oldEmail,
      verifiedAt: new Date(),
    },
  });
  const nasWork = async () => {
    const user = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
    const account = await db.nasAccount.findUniqueOrThrow({ where: { userId: owner.id } });
    return planNasWork(account, nasDesired(config, user, account), new Date());
  };
  assert.equal(await nasWork(), "none");

  // 1. Re-verification is required before anything is sent.
  const blocked = await call("/me/email", { email: newEmail }, owner.cookie);
  assert.equal(blocked.status, 403);
  assert.equal((await blocked.json()).error, "recent_login_required");
  assert.equal(await db.emailChange.count(), 0);
  assert.equal((await call("/me/email", { email: newEmail })).status, 401);
  await db.session.update({ where: { id: owner.sessionId }, data: { verifiedAt: new Date() } });

  // 2. An address another account uses is refused without saying whose it is; same for
  // the current address. Case and spaces are normalised before comparing.
  const taken = await call("/me/email", { email: neighbour.email.toUpperCase() }, owner.cookie);
  assert.equal(taken.status, 409);
  assert.deepEqual(await taken.json(), { error: "email_in_use" });
  assert.equal((await call("/me/email", { email: oldEmail }, owner.cookie)).status, 400);
  assert.equal((await call("/me/email", { email: "not-an-email" }, owner.cookie)).status, 400);
  assert.equal(await db.emailChange.count(), 0);

  // 3. The code goes to the new address only; the account keeps the old one meanwhile.
  const started = await call("/me/email", { email: newEmail.toUpperCase() }, owner.cookie);
  assert.equal(started.status, 200);
  assert.equal((await started.json()).email, newEmail);
  const code = codeIn(lastTo(newEmail));
  assert.ok(code, "the code is mailed to the new address");
  assert.equal(lastTo(oldEmail), undefined, "nothing goes to the old address yet");
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).email, oldEmail);
  const pending = await (await call("/me/email", undefined, owner.cookie)).json();
  assert.equal(pending.pending.email, newEmail);
  // Sends are rate limited: a second request within a minute is refused.
  assert.equal((await call("/me/email", { email: newEmail }, owner.cookie)).status, 429);

  // 4. A wrong code counts; another session of the same person cannot use the code.
  const wrong = code === "00000000" ? "11111111" : "00000000";
  assert.equal((await call("/me/email/verify", { code: wrong }, owner.cookie)).status, 400);
  assert.equal((await db.emailChange.findFirstOrThrow()).attempts, 1);
  const secondToken = sessionToken();
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: owner.id,
      tokenHash: sessionDigest(secondToken),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  const secondCookie = `${sessionCookieName(config.PUBLIC_ORIGIN)}=${secondToken}`;
  assert.equal((await call("/me/email/verify", { code }, secondCookie)).status, 400);
  assert.equal((await call("/me/email/verify", { code: "123" }, owner.cookie)).status, 400);

  // An expired code is refused, even when correct.
  await db.emailChange.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await call("/me/email/verify", { code }, owner.cookie)).status, 400);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: owner.id } })).email, oldEmail);

  // Five wrong codes end a request.
  await pastCooldown(owner.id);
  assert.equal((await call("/me/email", { email: newEmail }, owner.cookie)).status, 200);
  const lockedCode = codeIn(lastTo(newEmail))!;
  for (let attempt = 0; attempt < 5; attempt++)
    await call(
      "/me/email/verify",
      { code: lockedCode === wrong ? "22222222" : wrong },
      owner.cookie,
    );
  assert.equal((await call("/me/email/verify", { code: lockedCode }, owner.cookie)).status, 400);

  // 5. The right code swaps the address, tells the old one (masked, no links), voids sign-in
  // codes mailed to the old address and leaves the NAS account needing DSM's new email.
  await pastCooldown(owner.id);
  assert.equal((await call("/me/email", { email: newEmail }, owner.cookie)).status, 200);
  const goodCode = codeIn(lastTo(newEmail))!;
  const oldSignInCode = await db.emailChallenge.create({
    data: {
      userId: owner.id,
      purpose: "SIGN_IN",
      email: oldEmail,
      codeHash: "x",
      expiresAt: new Date(Date.now() + 600_000),
    },
  });
  const verified = await call("/me/email/verify", { code: goodCode }, owner.cookie);
  assert.equal(verified.status, 200);
  const changed = await db.user.findUniqueOrThrow({ where: { id: owner.id } });
  assert.equal(changed.email, newEmail);
  assert.ok(changed.emailVerifiedAt && changed.emailVerifiedAt > owner.emailVerifiedAt!);
  const notice = lastTo(oldEmail);
  assert.ok(notice, "the old address is told");
  assert.match(notice.text, /o\*\*\*@hsulab\.test/);
  assert.ok(!notice.text.includes(newEmail), "the new address is masked");
  assert.ok(!/https?:\/\//.test(notice.text), "the notice has no action links");
  assert.ok(
    (await db.emailChallenge.findUniqueOrThrow({ where: { id: oldSignInCode.id } })).consumedAt,
  );
  assert.equal(await nasWork(), "refresh", "DSM is due the new email");
  // Self-service: the confirming session stays; every other sign-in of the account ends.
  assert.equal((await call("/me", undefined, owner.cookie)).status, 200, "this session stays");
  assert.equal((await call("/me", undefined, secondCookie)).status, 401, "other devices end");
  assert.equal(
    await db.session.count({ where: { userId: owner.id, revokedAt: null } }),
    1,
    "only the confirming session is left",
  );
  assert.equal(
    await db.session.count({ where: { userId: neighbour.id, revokedAt: null } }),
    1,
    "other accounts keep their sessions",
  );
  const audit = await db.auditEvent.findFirstOrThrow({
    where: { action: "user.email.change", targetId: owner.id },
  });
  assert.equal(audit.actorId, owner.id);
  assert.equal((audit.detail as { sessionsRevoked?: number }).sessionsRevoked, 1);
  assert.ok(!JSON.stringify(audit.detail).includes(newEmail), "audit keeps addresses masked");
  // The same code cannot be replayed.
  assert.equal((await call("/me/email/verify", { code: goodCode }, owner.cookie)).status, 400);
  // The profile and OIDC claims read User.email, so the next token carries the new address.
  assert.equal((await (await call("/me", undefined, owner.cookie)).json()).email, newEmail);

  // 6. Administrators: role and recent sign-in required; a link goes to the new address and
  // nothing changes until it is confirmed with a POST.
  const targetNew = `target-new-${suffix}@hsulab.test`;
  assert.equal(
    (await call(`/admin/users/${target.id}/email`, { email: targetNew }, neighbour.cookie)).status,
    403,
  );
  const staleAdmin = await person("stale-admin", { admin: true });
  assert.equal(
    (await call(`/admin/users/${target.id}/email`, { email: targetNew }, staleAdmin.cookie)).status,
    403,
  );
  assert.equal(
    (await call(`/admin/users/${target.id}/email`, { email: newEmail }, admin.cookie)).status,
    409,
    "an address in use is refused",
  );
  assert.equal(
    (await call(`/admin/users/${randomUUID()}/email`, { email: targetNew }, admin.cookie)).status,
    404,
  );
  failNext = true;
  assert.equal(
    (await call(`/admin/users/${target.id}/email`, { email: targetNew }, admin.cookie)).status,
    502,
    "a refused delivery is reported",
  );
  await pastCooldown(target.id);
  const requested = await call(
    `/admin/users/${target.id}/email`,
    { email: targetNew },
    admin.cookie,
  );
  assert.equal(requested.status, 200);
  const token = tokenIn(lastTo(targetNew));
  assert.ok(token, "a confirmation link is mailed to the new address");
  assert.equal(
    (await db.user.findUniqueOrThrow({ where: { id: target.id } })).email,
    target.email,
    "pending until confirmed",
  );
  assert.equal(
    (await (await call(`/admin/users/${target.id}/email`, undefined, admin.cookie)).json()).pending
      .email,
    targetNew,
  );
  assert.ok(
    await db.auditEvent.findFirst({
      where: {
        action: "user.email.change_request",
        actorId: admin.id,
        targetId: target.id,
        outcome: "requested",
      },
    }),
    "the administrator's request is audited",
  );
  // The preview reads only; an unknown token is gone.
  const preview = await call("/email-change/preview", { token });
  assert.equal(preview.status, 200);
  assert.deepEqual(
    { username: (await preview.clone().json()).username, email: (await preview.json()).email },
    { username: target.username, email: targetNew },
  );
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: target.id } })).email, target.email);
  assert.equal((await call("/email-change/preview", { token: "A".repeat(43) })).status, 410);
  assert.equal((await call("/email-change/confirm", { token: "short" })).status, 400);
  // Cross-site confirmation is refused like every other write.
  const crossSite = await app.request("/api/v1/email-change/confirm", {
    method: "POST",
    headers: { origin: "https://evil.test", "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
  assert.equal(crossSite.status, 403);
  // A second device of the target, to see that an administrator's change ends every session.
  await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: target.id,
      tokenHash: sessionDigest(sessionToken()),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 86_400_000),
    },
  });
  assert.equal((await call("/me", undefined, target.cookie)).status, 200);
  const confirmed = await call("/email-change/confirm", { token });
  assert.equal(confirmed.status, 200);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: target.id } })).email, targetNew);
  assert.ok(lastTo(target.email), "the old address is told when it takes effect");
  assert.equal((await call("/me", undefined, target.cookie)).status, 401, "signed out");
  assert.equal(
    await db.session.count({ where: { userId: target.id, revokedAt: null } }),
    0,
    "an administrator's change ends every session of the account",
  );
  assert.equal((await call("/me", undefined, admin.cookie)).status, 200, "not the admin's");
  assert.equal((await call("/email-change/confirm", { token })).status, 410, "one use only");
  const confirmAudit = await db.auditEvent.findFirstOrThrow({
    where: { action: "user.email.change", targetId: target.id },
  });
  assert.equal((confirmAudit.detail as { requestedBy?: string }).requestedBy, admin.id);

  // A newer request replaces the previous link; an expired link is gone.
  const again = `target-again-${suffix}@hsulab.test`;
  await pastCooldown(target.id);
  await call(`/admin/users/${target.id}/email`, { email: again }, admin.cookie);
  const first = tokenIn(lastTo(again))!;
  await pastCooldown(target.id);
  await call(`/admin/users/${target.id}/email`, { email: again }, admin.cookie);
  const second = tokenIn(lastTo(again))!;
  assert.notEqual(first, second);
  assert.equal((await call("/email-change/preview", { token: first })).status, 410);
  await db.emailChange.updateMany({
    where: { userId: target.id, consumedAt: null },
    data: { expiresAt: new Date(Date.now() - 1000) },
  });
  assert.equal((await call("/email-change/confirm", { token: second })).status, 410);

  // An address taken between request and confirmation is refused at the swap.
  const race = `race-${suffix}@hsulab.test`;
  await pastCooldown(target.id);
  await call(`/admin/users/${target.id}/email`, { email: race }, admin.cookie);
  const raceToken = tokenIn(lastTo(race))!;
  await db.user.update({ where: { id: neighbour.id }, data: { email: race } });
  assert.equal((await call("/email-change/confirm", { token: raceToken })).status, 409);
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: target.id } })).email, targetNew);

  process.stdout.write("Email change (self-service and administrator) checks passed.\n");
} finally {
  await db.emailChange.deleteMany();
  await db.emailChallenge.deleteMany();
  await db.nasAccount.deleteMany();
  await db.session.deleteMany();
  await db.userRole.deleteMany();
  await db.user.deleteMany();
  await db.auditEvent.deleteMany();
  await db.$disconnect();
}
