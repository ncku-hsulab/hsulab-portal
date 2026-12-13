import { withinHighRiskWindow } from "@/features/connect/session/key";

/** Only the current browser sign-in may reuse a delegation. An absent or
 * retired key needs a new key pair approved by a new Passkey assertion. */
export function terminalBinding(
  cached: { keyId: string; issuedAt?: string; expiresAt?: string } | undefined,
  live: readonly { keyId: string; current: boolean }[],
  now = Date.now(),
) {
  if (!cached || !live.some((key) => key.current && key.keyId === cached.keyId)) return "new";
  return cached.expiresAt &&
    Date.parse(cached.expiresAt) > now &&
    withinHighRiskWindow(cached.issuedAt, now)
    ? "reuse"
    : "renew";
}

// Portal challenges expire after two minutes. Leave time for the device prompt.
export function needsNewChallenge(requestedAt: number, now: number) {
  return now < requestedAt || now - requestedAt >= 90_000;
}
