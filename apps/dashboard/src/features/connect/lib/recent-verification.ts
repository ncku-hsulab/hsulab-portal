import { ApiError } from "@/api/client";
import { isConnectError } from "../api/request";
import { getConnectToken, invalidateConnectToken } from "../api/token";

/**
 * Connect's chain reset needs a verification within 5 minutes: the P6 token's `auth_time` is
 * the Portal session's last real verification, and Connect refuses an older one with 403
 * `recent_verification_required`. The dashboard routes that through Portal's own 確認是你本人
 * (ReauthProvider), then asks for a new token, which carries the new `auth_time`.
 */

/**
 * Connect's own window, with no extra margin of the dashboard's (signing UX, 2026-12-03): a
 * margin turned a 4-minute-old sign-in into one more 確認是你本人 that Connect did not need.
 */
const WINDOW_SECONDS = 5 * 60;

/** `auth_time` from the token's claims, without verifying it (Connect does that). */
export function authTime(token: string): number | null {
  const payload = token.split(".")[1];
  if (!payload) return null;
  try {
    const json = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as {
      auth_time?: unknown;
    };
    return typeof json.auth_time === "number" ? json.auth_time : null;
  } catch {
    return null;
  }
}

export const isRecent = (token: string, now = Date.now()) => {
  const at = authTime(token);
  return at !== null && now / 1000 - at < WINDOW_SECONDS;
};

/** Portal's re-verification signal, so `useReauth()` opens its dialog. */
const portalRecentLogin = () =>
  new ApiError(403, "此操作需要重新驗證身分。你仍保持登入。", "recent_login_required");

type Guard = <T>(action: () => Promise<T>) => Promise<T>;

/** Runs `action`; a Connect `recent_verification_required` asks 確認是你本人 once, then retries. */
export function withConnectReauth<T>(reauth: Guard, action: () => Promise<T>): Promise<T> {
  return reauth(async () => {
    try {
      return await action();
    } catch (failure) {
      if (isConnectError(failure) && failure.code === "recent_verification_required") {
        // The next attempt must ask Portal for a token with the new auth_time.
        invalidateConnectToken();
        throw portalRecentLogin();
      }
      throw failure;
    }
  });
}

/** Makes sure the next Connect call carries a recent verification, asking for one if not. */
export function ensureRecentVerification(reauth: Guard): Promise<void> {
  return reauth(async () => {
    invalidateConnectToken();
    const token = await getConnectToken();
    if (!isRecent(token.accessToken)) throw portalRecentLogin();
  });
}
