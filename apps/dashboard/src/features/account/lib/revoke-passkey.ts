import { ApiError, getReauthStatus } from "@/api/client";

/** Signing stopped for good, but the Passkey is still registered in Portal. */
export class OnlySigningStopped extends Error {
  constructor(cause: unknown) {
    super("The Passkey no longer signs, but it was not removed", { cause });
  }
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
}): Promise<void> {
  const signed = await steps.sign();
  await steps.verify();
  await steps.stopSigning(signed);
  await steps.remove().catch((cause: unknown) => {
    throw new OnlySigningStopped(cause);
  });
}
