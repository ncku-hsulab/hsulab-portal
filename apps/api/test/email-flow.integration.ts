import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createApp } from "../src/app.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { codeDigest } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.host !== "127.0.0.1:55432")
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
  process.stdout.write("Email login rollback, one-time code, and concurrent cooldown verified.\n");
} finally {
  await db.auditEvent.deleteMany({ where: { targetId: user.id } });
  await db.user.delete({ where: { id: user.id } });
  await db.$disconnect();
}
