/** A cached key may have been revoked, even after a successful Portal re-check.
 * GET /device-keys only lists live delegations. Use the one-terminal Passkey
 * path when the cache no longer belongs to this sign-in. */
export function needsDirectSignature(
  cached: { keyId: string } | undefined,
  live: readonly { keyId: string; current: boolean }[],
) {
  return !!cached && !live.some((key) => key.current && key.keyId === cached.keyId);
}

// Portal challenges expire after two minutes. Leave time for the device prompt.
export function needsNewChallenge(requestedAt: number, now: number) {
  return now < requestedAt || now - requestedAt >= 90_000;
}
