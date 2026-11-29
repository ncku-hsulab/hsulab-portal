/**
 * Whether the portal runs as an installed app (home screen, Dock or desktop app window)
 * rather than in a browser tab. iOS reports it through `navigator.standalone`; everything
 * else through the display-mode media query.
 */
export function isStandalone(win: Window = window): boolean {
  return (
    win.matchMedia?.("(display-mode: standalone)").matches === true ||
    (win.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/**
 * How a sign-in hop through another site (GitHub, Discord) runs:
 * - "popup": installed Chromium apps (desktop, Android). The other site opens in a normal
 *   browser window, which shares this app's cookies, and the app window never leaves the
 *   portal (GitHub's passkeys fail inside an app window).
 * - "window": browser tabs (back and forward work there) and Apple's web apps. iOS and
 *   macOS Safari web apps keep their own cookies, apart from Safari, where a popup would
 *   open: signing in there would not sign the app in. The hop stays in the app window,
 *   which comes back to the portal.
 */
export type AuthWindowMode = "popup" | "window";

export function authWindowMode(env: { standalone: boolean; userAgent: string }): AuthWindowMode {
  if (!env.standalone) return "window";
  const chromium = /Chrome\/|Chromium\/|Edg\//.test(env.userAgent);
  const apple = /iPhone|iPad|iPod|Macintosh/.test(env.userAgent) && !chromium;
  return chromium && !apple ? "popup" : "window";
}

export const currentAuthWindowMode = (): AuthWindowMode =>
  authWindowMode({ standalone: isStandalone(), userAgent: navigator.userAgent });
