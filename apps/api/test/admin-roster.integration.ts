// The signed administrator roster through the bridge's store, against PostgreSQL. The protocol's own
// vectors (fixtures/admin-roster-vectors.json, hsulab-connect-protocol v0.8.0) are parsed, stored and
// verified by the WASI verifier (apps/api/wasm, built by apps/api/scripts/rosterverify.sh). Checks: a
// verified chain becomes the administrators and moves the gateway access generation (the trigger), a
// chain that does not verify is refused with nothing written, and revocation positions reach the verifier.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDb } from "../src/lib/db.ts";
import { adminRosterState, watchActiveRoster } from "../src/lib/admin-roster.ts";
import {
  parseRosterEnvelope,
  storeRosterVersions,
} from "../src/features/connect-bridge/admin-roster.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is required");
const db = createDb(databaseUrl);

type Case = {
  name: string;
  now: string;
  verifier: { rpId: string; origins: string[] };
  genesisHash: string;
  envelopes: unknown[];
  rosterRevokedAt?: Record<string, number>;
  chainRevoked?: unknown[];
  expect: { accept?: boolean; version?: number; admins?: { userId: string }[]; reject?: string };
};
const vectors = JSON.parse(
  readFileSync(new URL("./fixtures/admin-roster-vectors.json", import.meta.url), "utf8"),
) as { cases: Case[] };
const named = (name: string): Case => {
  const found = vectors.cases.find((item) => item.name === name);
  assert.ok(found, name);
  return found;
};

async function reset() {
  await db.adminRosterVersion.deleteMany();
  await db.adminRosterRevocation.update({
    where: { id: 1 },
    data: { chainRevoked: [], rosterRevokedAt: {} },
  });
}

async function watch(item: Case) {
  return watchActiveRoster(db, {
    anchor: {
      genesis: item.genesisHash,
      rpId: item.verifier.rpId,
      origins: item.verifier.origins,
    },
    topic: "admin-roster-integration",
    fallbackMs: 3_600_000,
    now: () => new Date(item.now),
  });
}

async function gatewayGeneration(): Promise<bigint> {
  const row = await db.gatewayAuthState.findUniqueOrThrow({ where: { id: 1 } });
  return row.generation;
}

try {
  // 1. A verified chain: stored, the state follows, the gateway generation moves.
  await reset();
  const good = named("accepted: the genesis, an administrator added, then another removed");
  const stop = await watch(good);
  const beforeStore = await gatewayGeneration();
  const parsed = good.envelopes.map((envelope) => parseRosterEnvelope(envelope));
  assert.ok(parsed.every(Boolean), "every vector envelope parses");
  const stored = await storeRosterVersions(db, parsed as NonNullable<(typeof parsed)[number]>[], {
    now: new Date(good.now),
  });
  assert.deepEqual(stored, {
    ok: true,
    stored: good.envelopes.length,
    current: { version: good.expect.version, hash: (parsed.at(-1) as { hash: string }).hash },
  });
  const state = adminRosterState();
  assert.equal(state.status, "verified");
  if (state.status === "verified") {
    assert.deepEqual(
      [...state.roster.userIds].sort(),
      (good.expect.admins ?? []).map((admin) => admin.userId).sort(),
    );
  }
  assert.ok((await gatewayGeneration()) > beforeStore, "the roster store moves the gateway state");
  stop();

  // 2. A chain whose content does not verify (a signed field changed) is refused and writes nothing.
  await reset();
  const tampered = JSON.parse(JSON.stringify(good.envelopes[0])) as { payload: string };
  const doc = JSON.parse(Buffer.from(tampered.payload, "base64url").toString("utf8")) as {
    issuedAt: string;
  };
  doc.issuedAt = "2026-12-09T10:00:01Z";
  tampered.payload = Buffer.from(JSON.stringify(doc)).toString("base64url");
  const bad = parseRosterEnvelope(tampered);
  assert.ok(bad, "the tampered envelope is well formed, only its signature is wrong");
  const beforeBad = await gatewayGeneration();
  const refused = await storeRosterVersions(db, [bad], { now: new Date(good.now) });
  assert.deepEqual(refused, { ok: false, refusal: "roster_chain_invalid", version: 1 });
  assert.equal(await db.adminRosterVersion.count(), 0);
  assert.equal(await gatewayGeneration(), beforeBad, "a refused batch moves nothing");

  // 3. Revocation positions reach the verifier: the vector that a revoked passkey signs is refused
  //    only when the push carries its positions.
  await reset();
  const revoked = named("rejected: passkey B revoked at version 2 signs version 3");
  const revokedParsed = revoked.envelopes.map((envelope) => parseRosterEnvelope(envelope));
  assert.ok(revokedParsed.every(Boolean));
  const withPositions = await storeRosterVersions(
    db,
    revokedParsed as NonNullable<(typeof revokedParsed)[number]>[],
    {
      now: new Date(revoked.now),
      revocations: { chainRevoked: [], rosterRevokedAt: revoked.rosterRevokedAt ?? {} },
    },
  );
  assert.equal(withPositions.ok, false, "a revoked passkey cannot sign a later version");
  assert.equal(await db.adminRosterVersion.count(), 0);
  console.log("admin roster integration: ok");
} finally {
  await db.$disconnect();
}
