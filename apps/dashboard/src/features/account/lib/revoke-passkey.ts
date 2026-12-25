import { ApiError, getReauthStatus } from "@/api/client";
import { errorMessage } from "@/lib/errors";
import { retryWhile } from "@/lib/retry";

/** Signing stopped for good, but the Passkey is still registered in Portal. */
export class OnlySigningStopped extends Error {
  constructor(cause: unknown) {
    super("The Passkey no longer signs, but it was not removed", { cause });
  }
}

/** Portal keeps the Passkey that is the root of the person's chain until Connect says it stopped signing. */
const signingNotStopped = (failure: unknown) =>
  failure instanceof ApiError && failure.code === "signing_not_stopped";

/** Removes a Passkey that stopped signing. Connect's word to Portal takes a few seconds. */
export const removeOnceStopped = (remove: () => Promise<void>, wait?: { everyMs: number }) =>
  retryWhile(signingNotStopped, remove, wait);

/**
 * What to say when a Passkey was not removed, with the next step. `signing` is what the page knows from
 * Connect: whether it stopped, or nothing because Connect does not answer.
 */
export function removalProblem(failure: unknown, signing: "stopped" | "unknown"): string {
  if (!signingNotStopped(failure)) return errorMessage(failure, "暫時無法撤銷 Passkey。");
  return signing === "unknown"
    ? "它還能為機器簽署，要先停止簽署。HsuLab Connect 暫時沒有回應，請稍後再撤銷。"
    : "停止簽署還沒同步完成，請稍後再撤銷一次。如果一直不行，用另一把 Passkey 重設簽署。";
}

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
 * Removes a Passkey that also signs. Stopping the signing cannot be undone, so everything a person can
 * still cancel comes before it: the signature first (its prompt opens inside the click), then the
 * verification.
 */
export async function removeSigningPasskey<Signed>(steps: {
  sign: () => Promise<Signed>;
  verify: () => Promise<void>;
  stopSigning: (signed: Signed) => Promise<unknown>;
  remove: () => Promise<void>;
  /** How often to ask again; tests set it. */
  wait?: { everyMs: number };
}): Promise<void> {
  const signed = await steps.sign();
  await steps.verify();
  await steps.stopSigning(signed);
  await removeOnceStopped(steps.remove, steps.wait).catch((cause: unknown) => {
    throw new OnlySigningStopped(cause);
  });
}
