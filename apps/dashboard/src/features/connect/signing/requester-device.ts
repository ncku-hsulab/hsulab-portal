import { UserFacingError } from "@/lib/errors";
import type { RequesterDevice } from "../api/types";
import { fromBase64Url, keyIdOf } from "./bytes";
import { keyWords } from "./fingerprint";

/**
 * The requester's device as the approver checks it (PROTOCOL.md 12.1a BE-1): the key ID and the
 * six words are recomputed here from the raw Ed25519 key, the way the CLI derives them
 * (`policy.KeyIDFor`, `wordlist.Fingerprint`). The words shown and the grant's `deviceKey` come
 * from this computation, never from the server's strings alone.
 */
export type CheckedDevice =
  | { ok: true; keyId: string; words: string[] }
  | { ok: false; reason: "key" | "mismatch" };

export async function checkRequesterDevice(device: RequesterDevice): Promise<CheckedDevice> {
  let bytes: Uint8Array;
  try {
    bytes = fromBase64Url(device.publicKey);
  } catch {
    return { ok: false, reason: "key" };
  }
  if (bytes.length !== 32) return { ok: false, reason: "key" };
  const [keyId, words] = await Promise.all([keyIdOf(device.publicKey), keyWords(device.publicKey)]);
  if (keyId !== device.keyId || words.join(" ") !== device.words.trim().split(/\s+/).join(" "))
    return { ok: false, reason: "mismatch" };
  return { ok: true, keyId, words };
}

export const deviceMismatchMessage =
  "HsuLab Connect 回報的裝置指紋和這裡從金鑰算出的不一致，已停止，沒有簽署。請通知管理員。";

/** The grant's `deviceKey`, or a refusal before any Touch ID prompt. */
export async function boundDeviceKey(device: RequesterDevice): Promise<string> {
  const checked = await checkRequesterDevice(device);
  if (!checked.ok) throw new UserFacingError(deviceMismatchMessage);
  return checked.keyId;
}
