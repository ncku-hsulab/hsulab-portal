import { ApiError, getReauthStatus } from "@/api/client";
import type { Passkey } from "@/api/contract";
import type { DeviceChain } from "@/features/connect/api/types";
import { passkeyCanSign } from "@/features/connect/signing-devices/linkable-passkey";
import { needsAnotherPasskey, signerFor } from "@/features/connect/signing-devices/signers";

/** Signing stopped for good, but the Passkey is still registered in Portal. */
export class OnlySigningStopped extends Error {
  constructor(cause: unknown) {
    super("The Passkey no longer signs, but it was not removed", { cause });
  }
}

/**
 * What a removal does to the Passkey's signing in HsuLab Connect. Portal never refuses a removal, and a
 * removal does not end signing (PROTOCOL.md 12.35, rule 5).
 * - `none`: it does not sign.
 * - `stops`: another Passkey can confirm the end of its signing, so that comes first.
 * - `stays`: it is the only one that signs, or stopping it just failed. It signs until it is stopped later.
 * - `unknown`: Connect does not answer.
 */
export type SigningAfterRemoval = "none" | "stops" | "stays" | "unknown";

/** `chain` is null while Connect does not answer. `stopFailed`: its signing could not be stopped just now. */
export function signingAfterRemoval(
  passkey: Passkey,
  chain: Pick<DeviceChain, "keys"> | null,
  stopFailed: boolean,
): SigningAfterRemoval {
  if (!passkeyCanSign(passkey)) return "none";
  if (!chain) return "unknown";
  const key = signerFor(chain, passkey.credentialId);
  if (!key) return "none";
  return stopFailed || needsAnotherPasskey(chain, [key.id]) ? "stays" : "stops";
}

/** What to say about its signing: before the removal, and after it when something is left to do. */
export const removalWords: Record<SigningAfterRemoval, { before: string; after?: string }> = {
  none: { before: "之後不能再用它登入；已登入的裝置會保持登入。" },
  stops: { before: "之後不能再用它登入或簽署；已登入的裝置會保持登入。" },
  stays: {
    before: "之後不能再用它登入，但它還能簽署，你的機器之間仍會連線。",
    after: "你的機器之間仍會連線。要停止它簽署，請先新增或開啟另一把 Passkey。",
  },
  unknown: {
    before: "之後不能再用它登入。HsuLab Connect 暫時沒有回應；如果它還能簽署，之後要回到這裡停止。",
  },
};

/**
 * Refuses as the server does before it removes a Passkey: a strong verification within the sign-in
 * window. (An account with a Passkey always has a strong method.)
 */
export async function requireVerified(): Promise<void> {
  const { recentUntil, strong } = await getReauthStatus();
  if (!recentUntil) throw new ApiError(403, "這項操作需要重新驗證。", "recent_login_required");
  if (!strong) throw new ApiError(403, "這項操作需要重新驗證。", "strong_factor_required");
}

/**
 * Stops a Passkey's signing, then removes it. Stopping cannot be undone, so everything a person can still
 * cancel comes before it: the signature first (its prompt opens inside the click), then the verification.
 */
export async function removeSigningPasskey<Signed>(steps: {
  sign: () => Promise<Signed>;
  verify: () => Promise<void>;
  stopSigning: (signed: Signed) => Promise<unknown>;
  remove: () => Promise<void>;
}): Promise<void> {
  const signed = await steps.sign();
  await steps.verify();
  await steps.stopSigning(signed);
  await steps.remove().catch((cause: unknown) => {
    throw new OnlySigningStopped(cause);
  });
}
