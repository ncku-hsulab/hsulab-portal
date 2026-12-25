import { afterEach, beforeEach, expect, test } from "bun:test";
import { setTokenSource } from "../src/features/connect/api/token";
import { keyIdOf } from "../src/features/connect/signing/bytes";
import {
  ANOTHER_PASSKEY_FIRST,
  prepareRevocation,
  signRevocationDocuments,
} from "../src/features/connect/signing/revocation";

const USER = "11111111-1111-4111-8111-111111111111";
const options = { lost: false, alsoRemoveApproved: false, alsoRevokeGrants: false };
const realFetch = globalThis.fetch;

/** Connect with these signing Passkeys, asked to revoke the first one. */
async function connect(publicKeys: string[]) {
  const keyId = await keyIdOf(publicKeys[0]!);
  const document = {
    type: "hsulab.key-revocation/1",
    userId: USER,
    keyId,
    revokedAtChainSeq: 2,
    revokedAtHeadHash: "head",
  };
  const items = publicKeys.map((publicKey, chainSeq) => ({
    id: `key-${chainSeq}`,
    kind: "PASSKEY",
    label: `Passkey ${chainSeq}`,
    chainSeq,
    publicKey,
    credentialId: `cred${chainSeq}`,
    createdAt: "2026-12-25T00:00:00Z",
  }));
  globalThis.fetch = (async (input: RequestInfo | URL) =>
    Response.json(
      String(input).includes("revoke-preview")
        ? { documents: [{ keyId, document }], chains: [], connections: [] }
        : { userId: USER, chainRootKeyId: keyId, links: [], items },
    )) as typeof fetch;
}

beforeEach(() =>
  setTokenSource(async () => ({ accessToken: "t", expiresAt: Date.now() + 300_000 })),
);
afterEach(() => {
  globalThis.fetch = realFetch;
});

test("the browser offers only the Passkeys that stay: a key never revokes itself", async () => {
  await connect(["Zmlyc3Q", "c2Vjb25k"]);
  const { chain } = await prepareRevocation("key-0", options);
  expect(chain.map((passkey) => passkey.label)).toEqual(["Passkey 1"]);
});

test("with no Passkey left to confirm, it says what comes first and opens no prompt", async () => {
  await connect(["Zmlyc3Q"]);
  const prep = await prepareRevocation("key-0", options);
  await expect(signRevocationDocuments(prep)).rejects.toThrow(ANOTHER_PASSKEY_FIRST);
});
