import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { codeDigest } from "../src/lib/security.ts";
import { MailFailure } from "../src/lib/mail.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_email_flow_test";
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const db = createDb(databaseUrl.href);
const suffix = randomUUID().slice(0, 8);
const challengeId = randomUUID();
const code = "12345678";
const user = await db.user.create({
  data: {
    username: `email-flow-${suffix}`,
    email: `email-flow-${suffix}@hsulab.test`,
    displayName: "Email Flow Test",
  },
});
const challenge = await db.emailChallenge.create({
  data: {
    id: challengeId,
    userId: user.id,
    purpose: "SIGN_IN",
    email: user.email,
    codeHash: codeDigest(config.OTP_SECRET, challengeId, code),
    expiresAt: new Date(Date.now() + 600_000),
  },
});
const app = createApp({
  db,
  config,
  mailer: {
    async sendCode() {
      throw new Error("not used");
    },
    async sendNotice() {
      throw new Error("not used");
    },
  },
});

function verify() {
  return app.request("/api/v1/auth/email/verify", {
    method: "POST",
    headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
    body: JSON.stringify({ identity: user.username, code }),
  });
}

try {
  await db.$executeRaw`ALTER TABLE "Session" ADD CONSTRAINT email_flow_test_failure CHECK ("authMethod" <> 'EMAIL')`;
  try {
    assert.equal((await verify()).status, 500, "simulated session write failure must fail login");
    assert.equal(
      (await db.emailChallenge.findUniqueOrThrow({ where: { id: challenge.id } })).consumedAt,
      null,
    );
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).status, "PENDING");
    assert.equal(await db.session.count({ where: { userId: user.id } }), 0);
  } finally {
    await db.$executeRaw`ALTER TABLE "Session" DROP CONSTRAINT IF EXISTS email_flow_test_failure`;
  }

  const success = await verify();
  assert.equal(success.status, 200);
  assert.ok(success.headers.get("set-cookie"));
  assert.ok(
    (await db.emailChallenge.findUniqueOrThrow({ where: { id: challenge.id } })).consumedAt,
  );
  assert.equal(await db.session.count({ where: { userId: user.id } }), 1);
  assert.equal((await verify()).status, 401, "the same code must not create a second session");

  await db.emailChallenge.delete({ where: { id: challenge.id } });
  const sent: string[] = [];
  const startApp = createApp({
    db,
    config,
    mailer: {
      async sendCode(_recipient, nextCode) {
        sent.push(nextCode);
      },
      async sendNotice() {},
    },
  });
  const start = () =>
    startApp.request("/api/v1/auth/email/start", {
      method: "POST",
      headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ identity: user.username }),
    });
  const responses = await Promise.all(Array.from({ length: 8 }, () => start()));
  assert.ok(responses.every((response) => response.status === 200));
  assert.equal(sent.length, 1, "concurrent requests must deliver only one code");
  assert.equal(await db.emailChallenge.count({ where: { userId: user.id } }), 1);
  assert.equal((await start()).status, 200);
  assert.equal(sent.length, 1, "the cooldown must not deliver another code");

  for (const failure of [
    new MailFailure("unknown", "receipt lost"),
    new Error("unclassified transport failure"),
    new MailFailure("rejected", "recipient rejected"),
    new MailFailure("limited", "rate limited", new Date(Date.now() + 120_000)),
  ]) {
    await db.emailChallenge.deleteMany({ where: { userId: user.id } });
    await db.auditEvent.deleteMany({ where: { targetId: user.id } });
    // Each case starts with a fresh per-source budget (it is shared, not per app instance).
    await db.rateLimitBucket.deleteMany({});
    let attempts = 0;
    let attemptedCode = "";
    const failureApp = createApp({
      db,
      config,
      mailer: {
        async sendCode(_recipient, nextCode) {
          attempts++;
          attemptedCode = nextCode;
          throw failure;
        },
        async sendNotice() {},
      },
    });
    const request = (path: "start" | "verify", nextCode?: string) =>
      failureApp.request(`/api/v1/auth/email/${path}`, {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ identity: user.username, ...(nextCode && { code: nextCode }) }),
      });
    assert.deepEqual(await (await request("start")).json(), { ok: true });
    assert.equal(await db.emailChallenge.count({ where: { userId: user.id } }), 1);
    assert.equal((await request("start")).status, 200);
    assert.equal(attempts, 1, "failed sends must still enforce the cooldown");
    const delivery = failure instanceof MailFailure ? failure.kind : "unknown";
    const audit = await db.auditEvent.findFirstOrThrow({
      where: { targetId: user.id, action: "auth.email.send" },
    });
    assert.equal(audit.outcome, delivery === "unknown" ? "unknown" : "failure");
    assert.deepEqual(audit.detail, { delivery });
    const recorded = await db.emailChallenge.findFirstOrThrow({ where: { userId: user.id } });
    assert.equal(recorded.consumedAt !== null, delivery !== "unknown");
    assert.ok(recorded.expiresAt.getTime() - recorded.createdAt.getTime() <= 600_000);
    assert.equal(
      (await request("verify", attemptedCode)).status,
      delivery === "unknown" ? 200 : 401,
      "a possibly delivered code remains usable; definitely rejected codes do not",
    );
    assert.equal((await request("verify", attemptedCode)).status, 401);
    for (let count = 1; count < 10; count++) {
      await db.emailChallenge.updateMany({
        where: { userId: user.id },
        data: { createdAt: new Date(Date.now() - 61_000) },
      });
      assert.equal((await request("start")).status, 200);
    }
    await db.emailChallenge.updateMany({
      where: { userId: user.id },
      data: { createdAt: new Date(Date.now() - 61_000) },
    });
    assert.equal((await request("start")).status, 200);
    assert.equal(attempts, 10, "failed sends must still enforce the daily quota");
    assert.equal(await db.emailChallenge.count({ where: { userId: user.id } }), 10);
  }

  await db.emailChallenge.deleteMany({ where: { userId: user.id } });
  await db.emailChallenge.create({
    data: {
      id: challengeId,
      userId: user.id,
      purpose: "SIGN_IN",
      email: user.email,
      codeHash: codeDigest(config.OTP_SECRET, challengeId, code),
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(Date.now() - 61_000),
    },
  });
  await start();
  const newestCode = sent.at(-1);
  assert.ok(newestCode);
  assert.equal(
    (
      await startApp.request("/api/v1/auth/email/verify", {
        method: "POST",
        headers: { origin: config.PUBLIC_ORIGIN, "content-type": "application/json" },
        body: JSON.stringify({ identity: user.username, code: newestCode }),
      })
    ).status,
    200,
  );
  assert.equal(
    (await verify()).status,
    401,
    "consuming the newest code must not revive an older code",
  );
  process.stdout.write(
    "Email login rollback, one-time code, concurrent cooldown, failed-send quotas and receipt loss verified.\n",
  );
} finally {
  await db.auditEvent.deleteMany({ where: { targetId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
