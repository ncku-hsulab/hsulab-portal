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
 * What a removal leaves behind in HsuLab Connect. Portal never refuses a removal, and a removed Passkey signs
 * nothing new. What it signed before stands until the Passkey is also stopped (PROTOCOL.md 12.35, rule 5).
 * - `none`: it does not sign.
 * - `stops`: another Passkey can confirm the stop, so that comes first.
 * - `onlySigner`: no other Passkey signs, so nothing can confirm the stop yet.
 * - `stopFailed`: another Passkey signs, but the stop could not be prepared or sent.
 * - `unknown`: Connect does not answer.
 */
export type SigningAfterRemoval = "none" | "stops" | "onlySigner" | "stopFailed" | "unknown";

/** `chain` is null while Connect does not answer. `stopFailed`: it could not be stopped just now. */
export function signingAfterRemoval(
  passkey: Passkey,
  passkeys: readonly Passkey[],
  chain: Pick<DeviceChain, "keys"> | null,
  stopFailed: boolean,
): SigningAfterRemoval {
  if (!passkeyCanSign(passkey)) return "none";
  if (!chain) return "unknown";
  const key = signerFor(chain, passkey.credentialId);
  if (!key) return "none";
  if (needsAnotherPasskey(chain, passkeys, [key.id])) return "onlySigner";
  return stopFailed ? "stopFailed" : "stops";
}

/** What to say about it: before the removal, and after it when something is left to do. */
export const removalWords: Record<SigningAfterRemoval, { before: string; after?: string }> = {
  none: { before: "之後不能再用它登入；已登入的裝置會保持登入。" },
  stops: { before: "之後不能再用它登入或簽署；已登入的裝置會保持登入。" },
  onlySigner: {
    before: "之後不能再用它登入或簽署。你的機器仍會連線，和其他成員共用的連線要重新確認。",
    after: "請新增或開啟另一把 Passkey，用它按「停止」，再到機器重新確認連線。",
  },
  stopFailed: {
    before: "暫時無法停止它簽過的連線。你仍可先撤銷，之後就不能再用它登入或簽署。",
    after: "它簽過的連線還沒停止，請到「已撤銷，機器仍會連線」按「停止」。",
  },
  unknown: {
    before: "之後不能再用它登入或簽署。HsuLab Connect 暫時沒有回應，它簽過的連線仍有效。",
    after: "它簽過的連線仍有效，要停止請稍後回到這裡。",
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
