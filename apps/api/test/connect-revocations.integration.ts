// Device-key revocations against PostgreSQL: the store keeps the lowest position per key, the database
// refuses to delete, truncate or raise a position, and a stored change bumps the directory generation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDb } from "../src/lib/db.ts";
import { storeRevocations } from "../src/features/connect-bridge/revocations.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const db = createDb(databaseUrl);

async function refused(statement: string) {
  await assert.rejects(db.$executeRawUnsafe(statement), /kept|only moves down|refused/, statement);
}

async function generation() {
  return (await db.connectDirectoryState.findUniqueOrThrow({ where: { id: 1 } })).generation;
}

try {
  await db.$executeRawUnsafe(`ALTER TABLE "ConnectKeyRevocation" DISABLE TRIGGER USER`);
  await db.connectKeyRevocation.deleteMany();
  await db.$executeRawUnsafe(`ALTER TABLE "ConnectKeyRevocation" ENABLE TRIGGER USER`);

  const alice = randomUUID();
  // Per run, so the audit count below is this run's alone on a database that keeps earlier runs.
  const keyId = `sha256:integration-key-${randomUUID()}`;
  const before = await generation();

  const signed = { payload: "p", signatures: [{ type: "webauthn", keyId }] };
  const first = await storeRevocations(db, [
    { userId: alice, keyId, chainSeq: 4, headHash: "head-4", envelope: signed },
  ]);
  assert.deepEqual(first, { ok: true, stored: 1, refused: [] });
  assert.equal((await generation()) > before, true, "a stored revocation moves the snapshot");

  // A higher position changes nothing and moves no generation.
  const mid = await generation();
  assert.deepEqual(
    await storeRevocations(db, [
      { userId: alice, keyId, chainSeq: 9, headHash: "head-9", envelope: signed },
    ]),
    { ok: true, stored: 0, refused: [] },
  );
  assert.equal(await generation(), mid);

  // A lower position with its envelope replaces the row.
  const envelope = signed;
  assert.deepEqual(
    await storeRevocations(db, [
      { userId: alice, keyId, chainSeq: 2, headHash: "head-2", envelope },
    ]),
    { ok: true, stored: 1, refused: [] },
  );
  const row = await db.connectKeyRevocation.findUniqueOrThrow({ where: { keyId } });
  assert.equal(row.chainSeq, 2);
  assert.equal(row.headHash, "head-2");
  assert.deepEqual(row.envelope, envelope);

  // Another user under the same key is refused for that entry; the other entries of the batch are stored.
  const other = randomUUID();
  const otherKey = "sha256:integration-other-key";
  assert.deepEqual(
    await storeRevocations(db, [
      { userId: other, keyId, chainSeq: 1, headHash: "x", envelope: signed },
      { userId: other, keyId: otherKey, chainSeq: 3, headHash: "y", envelope: signed },
    ]),
    {
      ok: true,
      stored: 1,
      refused: [{ keyId, userId: other, error: "revocation_user_conflict" }],
    },
  );
  assert.equal(await db.connectKeyRevocation.count({ where: { keyId: otherKey } }), 1);
  assert.equal(
    await db.auditEvent.count({
      where: { action: "connect.revocations.refused", targetId: keyId },
    }),
    1,
    "the refused entry is audited",
  );

  // The database refuses a raise, a delete and a truncation.
  await refused(`UPDATE "ConnectKeyRevocation" SET "chainSeq" = 7 WHERE "keyId" = '${keyId}'`);
  await refused(`DELETE FROM "ConnectKeyRevocation"`);
  await refused(`TRUNCATE "ConnectKeyRevocation"`);
  assert.equal(await db.connectKeyRevocation.count(), 2, "one row per key");

  console.log("connect revocations integration: ok");
} finally {
  await db.$disconnect();
}
