// The signed administrator roster through the bridge's store, against PostgreSQL (protocol v0.9.0
// vectors in fixtures/admin-roster-vectors.json, verified by the WASI verifier in apps/api/wasm). Checks:
// a verified chain becomes the administrators and moves the gateway access generation; a chain that does
// not verify is refused with nothing written; the version table is append-only in the database; the
// high watermark only moves up; a stored chain behind the watermark is a rollback (state failed); and a
// longer valid chain wins over a shorter stored one.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDb } from "../src/lib/db.ts";
import { adminRosterState, reloadAdminRoster, watchActiveRoster } from "../src/lib/admin-roster.ts";
import {
  parseRosterEnvelope,
  storeRosterVersions,
  type ParsedRosterVersion,
} from "../src/features/connect-bridge/admin-roster.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const db = createDb(databaseUrl);

type Case = {
  name: string;
  verifier: { rpId: string; origins: string[] };
  genesisHash: string;
  envelopes: unknown[];
  expect: { accept?: boolean; version?: number; headHash?: string; admins?: { userId: string }[] };
};
const vectors = JSON.parse(
  readFileSync(new URL("./fixtures/admin-roster-vectors.json", import.meta.url), "utf8"),
) as { cases: Case[] };
const named = (name: string): Case => {
  const found = vectors.cases.find((item) => item.name === name);
  assert.ok(found, name);
  return found;
};

const GOOD = "accepted: three administrators, two distinct users sign version 3";
const REVOKED = "rejected: a passkey revoked by version 2 signs version 3";

function parsedOf(item: Case): ParsedRosterVersion[] {
  const parsed = item.envelopes.map((envelope) => parseRosterEnvelope(envelope));
  assert.ok(parsed.every(Boolean), "every vector envelope parses");
  return parsed as ParsedRosterVersion[];
}

/**
 * Empties the roster tables of this test database. The append-only triggers are lifted for the reset
 * only (DISABLE TRIGGER), then restored; production never runs this.
 */
async function reset() {
  await db.$executeRawUnsafe(`ALTER TABLE "AdminRosterVersion" DISABLE TRIGGER USER`);
  await db.$executeRawUnsafe(`ALTER TABLE "AdminRosterWatermark" DISABLE TRIGGER USER`);
  try {
    await db.adminRosterVersion.deleteMany();
    await db.adminRosterWatermark.update({ where: { id: 1 }, data: { version: 0, hash: "" } });
  } finally {
    await db.$executeRawUnsafe(`ALTER TABLE "AdminRosterVersion" ENABLE TRIGGER USER`);
    await db.$executeRawUnsafe(`ALTER TABLE "AdminRosterWatermark" ENABLE TRIGGER USER`);
  }
}

/** Makes this process's roster anchor the vector's genesis (what the release pins). */
async function watch(item: Case) {
  return watchActiveRoster(db, {
    anchor: {
      genesis: item.genesisHash,
      rpId: item.verifier.rpId,
      origins: item.verifier.origins,
    },
    topic: "admin-roster-integration",
    fallbackMs: 3_600_000,
  });
}

async function gatewayGeneration(): Promise<bigint> {
  const row = await db.gatewayAuthState.findUniqueOrThrow({ where: { id: 1 } });
  return row.generation;
}

async function watermark() {
  return db.adminRosterWatermark.findUniqueOrThrow({ where: { id: 1 } });
}

/**
 * An operator-level bypass of the watermark trigger (DISABLE TRIGGER, then restored): the only way to
 * make the watermark run ahead of the stored chain, so the rollback path can be exercised.
 */
async function bypassWatermarkGuard(statement: string) {
  await db.$executeRawUnsafe(`ALTER TABLE "AdminRosterWatermark" DISABLE TRIGGER USER`);
  try {
    await db.$executeRawUnsafe(statement);
  } finally {
    await db.$executeRawUnsafe(`ALTER TABLE "AdminRosterWatermark" ENABLE TRIGGER USER`);
  }
}

/** A statement against the append-only table must be refused by the database. */
async function refused(statement: string) {
  await assert.rejects(
    db.$executeRawUnsafe(statement),
    /append-only|only moves up|is kept|is ahead of the stored roster|does not match the stored version/,
    statement,
  );
}

try {
  // 1. A verified chain: stored, the state follows, the watermark and the gateway generation move.
  await reset();
  const good = named(GOOD);
  const stop = await watch(good);
  const beforeStore = await gatewayGeneration();
  const parsed = parsedOf(good);
  const stored = await storeRosterVersions(db, parsed);
  assert.deepEqual(stored, {
    ok: true,
    stored: good.envelopes.length,
    current: { version: good.expect.version, hash: parsed.at(-1)!.hash },
  });
  const state = adminRosterState();
  assert.equal(state.status, "verified");
  if (state.status === "verified") {
    assert.deepEqual(
      [...state.roster.userIds].sort(),
      (good.expect.admins ?? []).map((admin) => admin.userId).sort(),
    );
    assert.deepEqual(state.roster.revokedSigners, []);
  }
  const high = await watermark();
  assert.equal(high.version, 3);
  assert.equal(high.hash, parsed.at(-1)!.hash);
  assert.ok((await gatewayGeneration()) > beforeStore, "the roster store moves the gateway state");
  stop();

  // 2. Append-only: the database refuses a change, a removal and a truncation of stored versions.
  await refused(`UPDATE "AdminRosterVersion" SET "hash" = "hash" WHERE "version" = 1`);
  await refused(`DELETE FROM "AdminRosterVersion"`);
  await refused(`TRUNCATE "AdminRosterVersion"`);
  assert.equal(await db.adminRosterVersion.count(), 3, "nothing was changed or removed");

  // 3. The watermark never moves down, and is never deleted.
  await refused(`UPDATE "AdminRosterWatermark" SET "version" = 2, "hash" = 'x' WHERE "id" = 1`);
  // H-6: the watermark never runs ahead of the stored chain, and must name a stored version's hash.
  await refused(`UPDATE "AdminRosterWatermark" SET "version" = 4, "hash" = 'x' WHERE "id" = 1`);
  await refused(`DELETE FROM "AdminRosterWatermark"`);

  // 4. A chain that does not verify (a signed field changed) is refused and writes nothing.
  await reset();
  const tampered = JSON.parse(JSON.stringify(good.envelopes[0])) as { payload: string };
  const doc = JSON.parse(Buffer.from(tampered.payload, "base64url").toString("utf8")) as {
    issuedAt: string;
  };
  doc.issuedAt = "2026-12-09T10:00:01Z";
  tampered.payload = Buffer.from(JSON.stringify(doc)).toString("base64url");
  const stop4 = await watch(good);
  const bad = parseRosterEnvelope(tampered);
  assert.ok(bad, "the tampered envelope is well formed, only its signature is wrong");
  const beforeBad = await gatewayGeneration();
  const refusedBad = await storeRosterVersions(db, [bad]);
  assert.deepEqual(refusedBad, { ok: false, refusal: "roster_chain_invalid", version: 1 });
  assert.equal(await db.adminRosterVersion.count(), 0);
  assert.equal(await gatewayGeneration(), beforeBad, "a refused batch moves nothing");
  stop4();

  // 5. A passkey revoked by version 2 cannot sign version 3 (the roster's own revokedSigners).
  await reset();
  const revoked = named(REVOKED);
  const stop5 = await watch(revoked);
  const refusedRevoked = await storeRosterVersions(db, parsedOf(revoked));
  assert.equal(refusedRevoked.ok, false, "a revoked passkey cannot sign a later version");
  assert.equal(await db.adminRosterVersion.count(), 0);
  assert.equal(await db.adminRosterWatermark.count({ where: { version: { gt: 0 } } }), 0);
  stop5();

  // 6. Rollback and recovery. The stored chain stops at version 2; the watermark (only reachable by
  // a bypass of its trigger) names version 3's real hash. The state fails: nobody is an administrator.
  // A longer valid chain that reaches the watermark with the matching hash restores service.
  await reset();
  const stop6 = await watch(good);
  const all6 = parsedOf(good);
  assert.equal((await storeRosterVersions(db, all6.slice(0, 2))).ok, true);
  await bypassWatermarkGuard(
    `UPDATE "AdminRosterWatermark" SET "version" = 3, "hash" = '${all6[2]!.hash}' WHERE "id" = 1`,
  );
  const behind = await reloadAdminRoster(db);
  assert.deepEqual(behind, { status: "failed", reason: "rollback" });
  assert.equal(adminRosterState().status, "failed");
  // The state stays failed while the stored chain is behind the watermark.
  assert.deepEqual(await reloadAdminRoster(db), { status: "failed", reason: "rollback" });
  // Recovery: the rest of the chain reaches the watermark, so the store accepts it.
  const restored = await storeRosterVersions(db, all6);
  assert.deepEqual(restored, { ok: true, stored: 1, current: { version: 3, hash: all6[2]!.hash } });
  assert.equal(adminRosterState().status, "verified");
  stop6();

  // 7. A longer valid chain wins: the store accepts the rest of the chain and the state is verified.
  await reset();
  const stop7 = await watch(good);
  const all = parsedOf(good);
  assert.equal((await storeRosterVersions(db, all.slice(0, 2))).ok, true);
  assert.equal((await watermark()).version, 2);
  const longer = await storeRosterVersions(db, all);
  assert.deepEqual(longer, {
    ok: true,
    stored: 1,
    current: { version: 3, hash: all[2]!.hash },
  });
  assert.equal((await watermark()).version, 3);
  assert.equal(adminRosterState().status, "verified");
  stop7();

  console.log("admin roster integration: ok");
} finally {
  await db.$disconnect();
}
