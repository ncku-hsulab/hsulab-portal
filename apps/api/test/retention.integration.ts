import assert from "node:assert/strict";
import { createDb } from "../src/lib/db.ts";
import { sessionDigest, sessionToken } from "../src/lib/security.ts";
import { pruneHistory } from "../src/features/retention/retention.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.host !== "127.0.0.1:55432")
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_retention_test";
const db = createDb(databaseUrl.href);
if ((await db.user.count()) !== 0) throw new Error("Retention database must be empty");
const now = new Date();
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
try {
  const user = await db.user.create({
    data: { username: "retention", email: "retention@hsulab.test", displayName: "Retention" },
  });
  const session = (createdAt: Date, expiresAt: Date, revokedAt: Date | null = null) =>
    db.session.create({
      data: {
        userId: user.id,
        tokenHash: sessionDigest(sessionToken()),
        authMethod: "PASSKEY",
        createdAt,
        expiresAt,
        revokedAt,
      },
    });
  const active = await session(daysAgo(40), daysAgo(-5));
  const recentlyRevoked = await session(daysAgo(10), daysAgo(-5), daysAgo(3));
  await session(daysAgo(60), daysAgo(31));
  await session(daysAgo(60), daysAgo(-5), daysAgo(31));
  await db.auditEvent.createMany({
    data: [
      { action: "old", targetType: "test", outcome: "success", createdAt: daysAgo(31) },
      { action: "recent", targetType: "test", outcome: "success", createdAt: daysAgo(29) },
    ],
  });
  await db.oidcArtifact.createMany({
    data: [
      { kind: "AccessToken", id: "old", ciphertext: new Uint8Array(1), expiresAt: daysAgo(2) },
      { kind: "AccessToken", id: "live", ciphertext: new Uint8Array(1), expiresAt: daysAgo(-1) },
      { kind: "Grant", id: "open", ciphertext: new Uint8Array(1), expiresAt: null },
    ],
  });
  const notification = (createdAt: Date) =>
    db.notification.create({
      data: {
        recipientId: user.id,
        topic: "security.mfa_changed",
        category: "security",
        subjectType: "user",
        subjectId: user.id,
        data: { change: "enabled" },
        url: "/security/authenticator",
        dedupeKey: `retention:${createdAt.toISOString()}`,
        createdAt,
      },
    });
  const oldNotice = await notification(daysAgo(31));
  const recentNotice = await notification(daysAgo(29));
  await db.notificationActionToken.createMany({
    data: [
      {
        notificationId: recentNotice.id,
        tokenHash: "a".repeat(64),
        actions: ["x"],
        expiresAt: daysAgo(2),
      },
      {
        notificationId: recentNotice.id,
        tokenHash: "b".repeat(64),
        actions: ["x"],
        expiresAt: daysAgo(-1),
      },
    ],
  });
  for (let index = 0; index < 25; index++)
    await db.gatewayConfigVersion.create({ data: { body: "{}", signature: "test" } });

  const counts = await pruneHistory(db, now);
  assert.equal(counts.sessions, 2, "only sessions ended more than 30 days ago go");
  assert.deepEqual(
    (await db.session.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } })).map(
      (row) => row.id,
    ),
    [active.id, recentlyRevoked.id],
  );
  assert.deepEqual(
    (await db.auditEvent.findMany()).map((row) => row.action),
    ["recent"],
    "audit events are kept 30 days",
  );
  assert.deepEqual(
    (await db.oidcArtifact.findMany({ orderBy: { id: "asc" } })).map((row) => row.id),
    ["live", "open"],
    "only artifacts expired over a day ago go",
  );
  assert.deepEqual(
    (await db.notification.findMany({ select: { id: true } })).map((row) => row.id),
    [recentNotice.id],
    "the inbox keeps 30 days",
  );
  assert.ok(oldNotice.id);
  assert.deepEqual(
    (await db.notificationActionToken.findMany()).map((row) => row.tokenHash),
    ["b".repeat(64)],
    "expired action tokens go a day after expiry",
  );
  const versions = await db.gatewayConfigVersion.findMany({ orderBy: { version: "asc" } });
  assert.equal(versions.length, 20, "the newest 20 gateway configurations stay");
  assert.equal(versions.at(-1)?.version, 25, "the published configuration is never removed");
  assert.deepEqual(
    Object.values(await pruneHistory(db, now)).filter(Boolean),
    [],
    "pruning twice is a no-op",
  );
  process.stdout.write(
    "Retention keeps active data, 30 days of history and the newest gateway configurations.\n",
  );
} finally {
  await db.gatewayConfigVersion.deleteMany();
  await db.oidcArtifact.deleteMany();
  await db.auditEvent.deleteMany();
  await db.user.deleteMany();
  await db.$disconnect();
}
