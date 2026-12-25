import assert from "node:assert/strict";
import test from "node:test";
import {
  acceptEntry,
  ChainError,
  emptyChain,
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
  signers: new Map(
    keys.map((key, position) => [
      key.keyId,
      { type: key.type, bytes: Buffer.from(key.publicKey, "base64url"), position },
    ]),
  ),
  machines: new Set(),
});

const memberKeysOf = (verifier: { memberKeys?: string[] }) =>
  new Map(
    (verifier.memberKeys ?? []).map((key) => {
      const bytes = Buffer.from(key, "base64url");
      return [passkeyKeyId(bytes), bytes];
    }),
  );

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
      const memberKeys = memberKeysOf(verifier);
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

type RootCase = {
  name: string;
  verifier: { memberKeys?: string[] };
  userId: string;
  links: unknown[];
  expect: {
    accept?: boolean;
    length?: number;
    headHash?: string;
    keys?: { keyId: string }[];
    reject?: string;
  };
};

test(
  "passkey-root vectors: the same roots start a chain as in the Go library",
  {
    skip: vectorsMissing,
  },
  async () => {
    const { cases } = vectors<{ cases: RootCase[] }>("passkey-root.json");
    assert.ok(
      cases.some((item) => item.verifier.memberKeys),
      "the checkout is older than the Portal link after an implicit root",
    );
    for (const { name, verifier, userId, links, expect } of cases) {
      const replay = async () => {
        let chain = emptyChain(userId);
        for (const link of links)
          chain = (await acceptEntry(chain, link, memberKeysOf(verifier))).chain;
        return chain;
      };
      const result = await replay().catch(codeOf);
      // The library also refuses a chain that ends at its implicit root. Portal names that root itself.
      if (expect.reject === "passkey_root_unlinked") {
        assert.equal(typeof result === "object" && result.head, "", name);
        continue;
      }
      if (expect.reject) {
        // Portal has one code for every assertion that does not verify.
        assert.equal(result, expect.reject.replace(/^webauthn_.*/, "signature_invalid"), name);
        continue;
      }
      assert.ok(typeof result === "object", `${name}: ${String(result)}`);
      assert.equal(result.length, expect.length, name);
      assert.equal(result.head, expect.headHash, name);
      assert.deepEqual(
        [...result.signers.keys()],
        expect.keys?.map((key) => key.keyId),
        name,
      );
    }
  },
);
