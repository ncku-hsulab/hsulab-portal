// Chain roots (round 3) against the database: the store keeps the latest per user, bumps the directory
// generation only when it changed, refuses a lower generation per user (the rest of the batch is stored,
// each refusal is audited), and the database refuses a delete, a truncate and a lowering update.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { storeChainRoots } from "../src/features/connect-bridge/chain-roots.ts";
import { createDb } from "../src/lib/db.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const url = new URL(databaseUrl);
if (url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
  throw new Error("This integration check runs only against a local database");
const db = createDb(databaseUrl);

const rootA = `sha256:${"a".repeat(64)}`;
const rootB = `sha256:${"b".repeat(64)}`;
const generation = async () =>
  (await db.connectDirectoryState.findUniqueOrThrow({ where: { id: 1 } })).generation;
async function refused(statement: string) {
  await assert.rejects(db.$executeRawUnsafe(statement), /is kept|only moves up/, statement);
}

try {
  await db.$executeRawUnsafe(`ALTER TABLE "ConnectChainRoot" DISABLE TRIGGER USER`);
  await db.connectChainRoot.deleteMany();
  await db.$executeRawUnsafe(`ALTER TABLE "ConnectChainRoot" ENABLE TRIGGER USER`);

  const alice = randomUUID();
  const bob = randomUUID();
  const before = await generation();

  assert.deepEqual(
    await storeChainRoots(db, [{ userId: alice, rootKeyId: rootA, generation: 1 }]),
    { ok: true, stored: 1, refused: [] },
  );
  assert.equal((await generation()) > before, true, "a new root moves the snapshot");

  // The same root again changes nothing and moves nothing.
  const mid = await generation();
  assert.deepEqual(
    await storeChainRoots(db, [{ userId: alice, rootKeyId: rootA, generation: 1 }]),
    { ok: true, stored: 0, refused: [] },
  );
  assert.equal(await generation(), mid);

  // The key of a removed root Passkey stays with its root, and goes when a new root is stored.
  const retired = () =>
    db.connectChainRoot
      .findUniqueOrThrow({ where: { userId: alice } })
      .then((row) => row.retiredPublicKey);
  await db.connectChainRoot.update({
    where: { userId: alice },
    data: { retiredPublicKey: new Uint8Array([1, 2, 3]) },
  });
  await storeChainRoots(db, [{ userId: alice, rootKeyId: rootA, generation: 2 }]);
  assert.deepEqual([...(await retired())!], [1, 2, 3], "the same root in a new generation");

  // A higher generation with a new root replaces the row.
  assert.deepEqual(
    await storeChainRoots(db, [{ userId: alice, rootKeyId: rootB, generation: 3 }]),
    { ok: true, stored: 1, refused: [] },
  );
  const row = await db.connectChainRoot.findUniqueOrThrow({ where: { userId: alice } });
  assert.equal(row.rootKeyId, rootB);
  assert.equal(row.chainGeneration, 3);
  assert.equal(row.retiredPublicKey, null);

  // A lower generation refuses that user only: Bob's new row is stored, Alice's stays, and the refusal is audited.
  const afterAlice = await generation();
  assert.deepEqual(
    await storeChainRoots(db, [
      { userId: bob, rootKeyId: rootA, generation: 1 },
      { userId: alice, rootKeyId: rootA, generation: 1 },
    ]),
    {
      ok: true,
      stored: 1,
      refused: [{ userId: alice, error: "chain_root_lower_generation" }],
    },
  );
  assert.equal(await db.connectChainRoot.count({ where: { userId: bob } }), 1);
  assert.equal(
    (await db.connectChainRoot.findUniqueOrThrow({ where: { userId: alice } })).rootKeyId,
    rootB,
    "the refused user keeps its stored root",
  );
  assert.equal(await generation(), afterAlice + 1n, "only the stored entry moves the generation");
  assert.equal(
    await db.auditEvent.count({
      where: { action: "connect.chain_roots.refused", targetId: alice },
    }),
    1,
    "the refusal is audited",
  );

  // Another root at the same generation is refused for that user.
  assert.deepEqual(
    await storeChainRoots(db, [{ userId: alice, rootKeyId: rootA, generation: 3 }]),
    { ok: true, stored: 0, refused: [{ userId: alice, error: "chain_root_conflict" }] },
  );

  // The database refuses a delete, a truncate, and an update that lowers the generation.
  await refused(`DELETE FROM "ConnectChainRoot"`);
  await refused(`TRUNCATE "ConnectChainRoot"`);
  await refused(`UPDATE "ConnectChainRoot" SET "chainGeneration" = 1 WHERE "userId" = '${alice}'`);
  assert.equal(await db.connectChainRoot.count(), 2, "Alice and Bob, one row each");

  console.log("connect chain roots integration: ok");
} finally {
  await db.$disconnect();
}
