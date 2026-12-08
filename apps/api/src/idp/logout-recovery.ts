/**
 * Where a logout that cannot finish its own step goes. A repeated or stale logout confirmation
 * (a resubmitted form, the back button, a window that was left on the logout page) and a failed
 * end-session request must not end on the generic sign-in error. Nothing here changes state:
 * the caller only reads the Portal sign-in cookie and the client's registered return addresses.
 */

/** A return address the requesting app registered, with the request's `state` to send back. */
export type LogoutTarget = { uri: string; state: string | undefined; registered: boolean };

export type LogoutRecovery =
  /** The sign-in is already gone and the app is known: continue there, as a normal logout does. */
  | { kind: "continue"; location: string }
  /** The sign-in is already gone and no app is known: the logout is finished (已登出). */
  | { kind: "signed-out" }
  /** The Portal sign-in is still here: the logout did not happen; the portal is the way on. */
  | { kind: "not-finished" };

/**
 * An address with `state` appended, as oidc-provider sends it after a normal logout. Only call
 * with an address that is registered for the client (`registered`).
 */
export function returnAddress(target: LogoutTarget): string {
  const url = new URL(target.uri);
  if (target.state !== undefined) url.searchParams.set("state", target.state);
  return url.href;
}

/**
 * Decides a failed logout. A still-active Portal sign-in is never reported as signed out, and
 * never redirected as if it were: the page leads to the portal to sign out there. Without one,
 * the logout is already finished, and the app's registered address (when the request named a
 * valid one) receives the browser.
 */
export function logoutRecovery(input: {
  signInActive: boolean;
  target: LogoutTarget | undefined;
}): LogoutRecovery {
  if (input.signInActive) return { kind: "not-finished" };
  if (input.target?.registered) return { kind: "continue", location: returnAddress(input.target) };
  return { kind: "signed-out" };
}

/**
 * The query of an end-session request without its post-logout address when the client did not
 * register it. oidc-provider refuses the whole logout for such an address; dropping it lets the
 * logout finish on the default logged-out page. The address is never followed either way.
 * Returns undefined when nothing needs to change, so the request is passed on untouched.
 */
export function dropUnregisteredReturn(
  search: string,
  isRegistered: (uri: string) => boolean,
): string | undefined {
  const params = new URLSearchParams(search);
  const uris = params.getAll("post_logout_redirect_uri");
  if (uris.every(isRegistered)) return undefined;
  params.delete("post_logout_redirect_uri");
  return params.toString();
}

/**
 * The message under 登出沒有完成 when the Portal sign-in is still active. A stale confirmation
 * is the only case that means the page expired; any other failure of the request is not.
 */
export function notFinishedMessage(route: "end_session" | "end_session_confirm"): string {
  return route === "end_session_confirm"
    ? "這個登出頁已過期，請回到單一入口再登出一次。"
    : "這次登出要求無法處理，請回到單一入口再登出一次。";
}
