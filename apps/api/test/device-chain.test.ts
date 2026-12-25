import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptEntry,
  ChainError,
  type DeviceChain,
} from "../src/features/connect-bridge/device-chain.ts";
import { passkeyKeyId } from "../src/features/connect-bridge/device-link.ts";
import { vectors, vectorsMissing } from "./support/vectors.ts";

type Case = {
  name: string;
  verifier: { memberKeys?: string[] };
  initial: {
    userId: string;
    length: number;
    headHash: string;
    keys: { keyId: string; type: "ed25519" | "webauthn"; publicKey: string }[];
  };
  steps: {
    name: string;
    envelope: unknown;
    expect: { accept?: boolean; version?: number; headHash?: string; reject?: string };
  }[];
};

const chainOf = ({ userId, length, headHash, keys }: Case["initial"]): DeviceChain => ({
  userId,
  length,
  head: headHash,
  rootKeyId: "",
  rootPending: false,
  signers: new Map(
    keys.map((key, position) => [
      key.keyId,
      { type: key.type, bytes: Buffer.from(key.publicKey, "base64url"), position },
    ]),
  ),
  machines: new Set(),
});

/** The refusal as the Go library names it. A document that does not fit its schema is invalid. */
const codeOf = (error: unknown) => (error instanceof ChainError ? error.code : "document_invalid");

test(
  "device-chain vectors: the same links extend a chain as in the Go library",
  {
    skip: vectorsMissing,
  },
  async () => {
    const { cases } = vectors<{ cases: Case[] }>("device-chain.json");
    assert.ok(
      cases.some((item) => item.verifier.memberKeys),
      "the checkout is older than the Portal-signed link",
    );
    for (const { name, verifier, initial, steps } of cases) {
      const memberKeys = new Map(
        (verifier.memberKeys ?? []).map((key) => {
          const bytes = Buffer.from(key, "base64url");
          return [passkeyKeyId(bytes), bytes];
        }),
      );
      let chain = chainOf(initial);
      for (const { name: step, envelope, expect } of steps) {
        const result = await acceptEntry(chain, envelope, memberKeys).catch(codeOf);
        // Portal takes only chains that a Passkey started; the library also reads older ones.
        const reject =
          initial.length === 0 && expect.accept ? "device_key_kind_unsupported" : expect.reject;
        if (reject) {
          assert.equal(result, reject, `${name}: ${step}`);
          continue;
        }
        assert.ok(typeof result === "object", `${name}: ${step}: ${String(result)}`);
        chain = result.chain;
        assert.equal(chain.length, expect.version, `${name}: ${step}`);
        assert.equal(chain.head, expect.headHash, `${name}: ${step}`);
      }
    }
  },
);
