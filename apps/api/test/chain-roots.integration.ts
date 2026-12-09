// Chain roots (round 3) against the database: the store keeps the latest per user, bumps the directory
// generation only when it changed, refuses a lower generation for the whole batch, and the database
// refuses a delete, a truncate and a lowering update.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { storeChainRoots } from "../src/features/connect-bridge/chain-roots.ts";
import { createDb } from "../src/lib/db.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const url = new URL(databaseUrl);
if (url.host !== "127.0.0.1:55460" || url.pathname !== "/portal_admin_roster_h1_test")
  throw new Error(
    "This integration check runs only against the local portal_admin_roster_h1_test database",
  );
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
    { ok: true, stored: 1 },
  );
  assert.equal((await generation()) > before, true, "a new root moves the snapshot");

  // The same root again changes nothing and moves nothing.
  const mid = await generation();
  assert.deepEqual(
    await storeChainRoots(db, [{ userId: alice, rootKeyId: rootA, generation: 1 }]),
    { ok: true, stored: 0 },
  );
  assert.equal(await generation(), mid);

  // A higher generation with a new root replaces the row.
  assert.deepEqual(
    await storeChainRoots(db, [{ userId: alice, rootKeyId: rootB, generation: 2 }]),
    { ok: true, stored: 1 },
  );
  const row = await db.connectChainRoot.findUniqueOrThrow({ where: { userId: alice } });
  assert.equal(row.rootKeyId, rootB);
  assert.equal(row.chainGeneration, 2);

  // A lower generation refuses the whole batch: Bob's new row is not written either.
  const afterAlice = await generation();
  assert.deepEqual(
    await storeChainRoots(db, [
      { userId: bob, rootKeyId: rootA, generation: 1 },
      { userId: alice, rootKeyId: rootA, generation: 1 },
    ]),
    { ok: false, refusal: "chain_root_lower_generation", userId: alice },
  );
  assert.equal(await db.connectChainRoot.count({ where: { userId: bob } }), 0);
  assert.equal(await generation(), afterAlice, "a refused batch moves nothing");

  // Another root at the same generation is refused.
  assert.deepEqual(
    await storeChainRoots(db, [{ userId: alice, rootKeyId: rootA, generation: 2 }]),
    { ok: false, refusal: "chain_root_conflict", userId: alice },
  );

  // The database refuses a delete, a truncate, and an update that lowers the generation.
  await refused(`DELETE FROM "ConnectChainRoot"`);
  await refused(`TRUNCATE "ConnectChainRoot"`);
  await refused(`UPDATE "ConnectChainRoot" SET "chainGeneration" = 1 WHERE "userId" = '${alice}'`);
  assert.equal(await db.connectChainRoot.count(), 1);

  console.log("connect chain roots integration: ok");
} finally {
  await db.$disconnect();
}
