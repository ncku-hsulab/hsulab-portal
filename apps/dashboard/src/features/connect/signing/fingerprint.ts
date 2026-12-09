import { fromBase64Url, hex, sha256 } from "./bytes";
import { canonicalBytes, type JsonObject } from "@/lib/connect-jcs";
import { WORDS } from "./wordlist";

/**
 * Six-word fingerprints (D13), the derivation hsulab-connect `pkg/wordlist.Fingerprint` uses, so
 * the dashboard, the CLI and the machines' native notices show the same words (PROTOCOL.md 12.1,
 * T-A wordlist encoding fix): SHA-256 of the bytes as a big-endian integer, reduced mod 1296^6,
 * written as six base-1296 digits, most significant first, each looked up in the EFF list.
 */

const COUNT = 1296n;
const SPACE = COUNT ** 6n;

/** The six digits of an already computed SHA-256 digest. */
export function digestIndexes(digest: Uint8Array): number[] {
  let value = BigInt(`0x${hex(digest)}`) % SPACE;
  const digits = Array.from({ length: 6 }, () => 0);
  for (let position = 5; position >= 0; position--) {
    digits[position] = Number(value % COUNT);
    value /= COUNT;
  }
  return digits;
}

export const digestWords = (digest: Uint8Array) =>
  digestIndexes(digest).map((index) => WORDS[index]!);

export async function fingerprintIndexes(data: Uint8Array): Promise<number[]> {
  return digestIndexes(await sha256(data));
}

export async function fingerprintWords(data: Uint8Array): Promise<string[]> {
  return digestWords(await sha256(data));
}

/**
 * A head hash (`base64url(SHA-256(payload))`) as words: the same words the review showed for
 * that payload, so 簽署紀錄 can be compared with it.
 */
export function headHashWords(headHash: string): string[] {
  try {
    return digestWords(fromBase64Url(headHash));
  } catch {
    return [];
  }
}

const utf8 = (text: string) => new TextEncoder().encode(text);

/** A grant's words: SHA-256 of the grant object exactly as it is canonicalized in the policy. */
export const grantWords = (grant: JsonObject) => fingerprintWords(canonicalBytes(grant));

/** A machine's words, over its raw Ed25519 public key (`machineWords` in the API). */
export const keyWords = (publicKey: string) => fingerprintWords(fromBase64Url(publicKey));

/**
 * The signer-chain words: the sorted `userId chainRootKeyId` lines of the pinned signers, joined
 * by newlines (`signerChainWords`). Computed here from the document being signed, so the words
 * shown never depend on what the server says about them.
 */
export function signerChainWords(signers: { userId: string; chainRootKeyId: string }[]) {
  const lines = signers.map((signer) => `${signer.userId} ${signer.chainRootKeyId}`).sort();
  return fingerprintWords(utf8(lines.join("\n")));
}

/** The words of any other signed document: over its canonical payload bytes. */
export const payloadWords = (payload: string) => fingerprintWords(fromBase64Url(payload));
