// The protocol's admin-roster verifier (v0.8.0, WASI) against its own test vectors
// (fixtures/admin-roster-vectors.json, copied from hsulab-connect-protocol testdata/vectors).
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";
import { verifyRosterChain } from "../src/lib/admin-roster-chain.ts";

const wasmPath = new URL("../wasm/rosterverify.wasm", import.meta.url);
const vectors = JSON.parse(
  readFileSync(new URL("./fixtures/admin-roster-vectors.json", import.meta.url), "utf8"),
) as {
  cases: {
    name: string;
    now: string;
    verifier: { rpId: string; origins: string[] };
    genesisHash: string;
    envelopes: unknown[];
    chainRevoked?: unknown[];
    rosterRevokedAt?: Record<string, number>;
    expect: {
      accept?: boolean;
      reject?: string;
      version?: number;
      headHash?: string;
      admins?: { userId: string; chainRootKeyId: string }[];
    };
  }[];
};

test("the verifier binary is built (apps/api/scripts/rosterverify.sh)", () => {
  assert.ok(existsSync(wasmPath), "apps/api/wasm/rosterverify.wasm is missing: run the script");
});

test("every protocol vector gives the protocol's answer through WASI", async () => {
  for (const item of vectors.cases) {
    const result = await verifyRosterChain({
      genesisHash: item.genesisHash,
      versions: item.envelopes,
      chainRevoked: (item.chainRevoked ?? []) as never,
      rosterRevokedAt: item.rosterRevokedAt ?? {},
      rpId: item.verifier.rpId,
      origins: item.verifier.origins,
      now: new Date(item.now),
    });
    if (item.expect.accept) {
      assert.equal(result.ok, true, item.name);
      if (!result.ok) continue;
      assert.equal(result.version, item.expect.version, item.name);
      assert.equal(result.hash, item.expect.headHash, item.name);
      assert.deepEqual(result.admins, item.expect.admins, item.name);
    } else {
      assert.equal(result.ok, false, item.name);
      if (!result.ok) assert.equal(result.code, item.expect.reject, item.name);
    }
  }
});
