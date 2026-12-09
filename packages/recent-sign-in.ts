/**
 * How recently a person must have proved who they are to do a high-risk action (owner decision,
 * 2026-12-03: free within ten minutes, then asked again). The one value shared by the Portal API, the
 * dashboard's high-risk window and the Connect `auth_time` freshness rule (mirrored there as
 * `auth.RecentSignInWindow`, with a test that pins it).
 */
export const RECENT_SIGN_IN_MS = 10 * 60_000;

export function isRecentSignIn(verifiedAt: Date, now = Date.now()): boolean {
  return now - verifiedAt.getTime() <= RECENT_SIGN_IN_MS;
}
