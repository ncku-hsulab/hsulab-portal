import type { z } from "zod";
import { passkeyKeyId } from "./device-link.ts";
import {
  acceptEntry,
  ChainError,
  emptyChain,
  keySignature,
  verifySignatures,
  type DeviceChain,
  type SigningKey,
  type TrustedMemberKeys,
} from "./device-chain.ts";

export const meshSignature = keySignature;

const MAX_CHAIN_LINKS = 1024;

type Input = { userId: string; rootKeyId: string; keyId: string; links: unknown[] };

/** What Portal knows about the member and its own keys. */
export type ChainTrust = {
  rootPublicKey: Uint8Array;
  /**
   * Where a revoked key stopped signing: the chain length then, and the head at that length. The
   * links it signed before stand (PROTOCOL.md 12.35).
   */
  revoked: ReadonlyMap<string, { chainSeq: number; headHash: string }>;
  /** The key IDs of the member's Passkeys in Portal. */
  registered: ReadonlySet<string>;
  memberKeys: TrustedMemberKeys;
};

/** One verified entry: the chain's head after it, and the key IDs that signed it. */
type Entry = { head: string; signedBy: string[] };

async function replay({ userId, links }: Input, memberKeys: TrustedMemberKeys) {
  if (links.length > MAX_CHAIN_LINKS) throw new ChainError("document_invalid");
  const entries: Entry[] = [];
  let chain = emptyChain(userId);
  for (const link of links) {
    const next = await acceptEntry(chain, link, memberKeys);
    chain = next.chain;
    entries.push({ head: chain.head, signedBy: next.signedBy });
  }
  return { chain, entries };
}

/**
 * Whether every link by a revoked key was signed below its position, on the chain it was revoked on
 * (Go replayState). Links that stop short of that head could be a fork, so they do not count.
 */
function revokedLinksStand(entries: readonly Entry[], revoked: ChainTrust["revoked"]): boolean {
  return entries.every(({ signedBy }, position) =>
    signedBy.every((keyId) => {
      const at = revoked.get(keyId);
      if (!at) return true;
      return position < at.chainSeq && entries[at.chainSeq - 1]?.head === at.headHash;
    }),
  );
}

/**
 * Whether Portal knows every Passkey that signed these links: the root, a registered one, or one revoked
 * for signing, which leaves its earlier links standing. Portal does not verify revocations: a false one can
 * make only links count that the removed Passkey really signed.
 */
function passkeysAreKnown(
  entries: readonly Entry[],
  chain: DeviceChain,
  { registered, revoked }: ChainTrust,
): boolean {
  return entries
    .flatMap(({ signedBy }) => signedBy)
    .filter((keyId) => chain.signers.get(keyId)?.type === "webauthn")
    .every((keyId) => keyId === chain.rootKeyId || registered.has(keyId) || revoked.has(keyId));
}

/** The key that `links` prove to be a signer of the member's chain. Throws when they do not. */
async function provenSigner(input: Input, trust: ChainTrust): Promise<SigningKey> {
  const { rootKeyId, keyId, links } = input;
  if (passkeyKeyId(trust.rootPublicKey) !== rootKeyId) throw new ChainError("root_mismatch");
  // The root names the chain itself, so it needs no links.
  if (keyId === rootKeyId && links.length === 0)
    return { type: "webauthn", bytes: trust.rootPublicKey };

  const { chain, entries } = await replay(input, trust.memberKeys);
  if (chain.rootKeyId !== rootKeyId) throw new ChainError("root_mismatch");
  const signer = chain.signers.get(keyId);
  if (!signer) throw new ChainError("signer_not_in_previous_set");
  if (!revokedLinksStand(entries, trust.revoked)) throw new ChainError("signer_revoked");
  // The links after the signer's own are there only to reach a revocation: they say nothing about it.
  if (!passkeysAreKnown(entries.slice(0, signer.position + 1), chain, trust))
    throw new ChainError("passkey_not_registered");
  return signer;
}

/** The proven signer, if Portal may vouch for it now: not revoked, and still registered when it is a Passkey. */
async function liveSigner(input: Input, trust: ChainTrust): Promise<SigningKey> {
  if (trust.revoked.has(input.keyId)) throw new ChainError("signer_revoked");
  const signer = await provenSigner(input, trust);
  if (signer.type === "webauthn" && !trust.registered.has(input.keyId))
    throw new ChainError("passkey_not_registered");
  return signer;
}

/**
 * The public key (base64url) of the live signer `links` prove, or false. With an assertion, that
 * key must also have signed it.
 */
export async function meshSignerPublicKey(
  input: Input,
  trust: ChainTrust,
  assertion?: { payload: Buffer; signature: z.infer<typeof meshSignature> },
): Promise<string | false> {
  try {
    const signer = await liveSigner(input, trust);
    if (assertion)
      await verifySignatures(
        assertion.payload,
        [assertion.signature],
        new Map([[input.keyId, signer]]),
      );
    return Buffer.from(signer.bytes).toString("base64url");
  } catch {
    // Malformed documents and keys throw too: whatever does not verify proves no signer.
    return false;
  }
}
