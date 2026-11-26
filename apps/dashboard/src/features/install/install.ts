/** Phones and tablets only; iPadOS reports a desktop Mac user agent with touch points. */
export type InstallPlatform = "ios" | "android" | "other";

export function installPlatform(userAgent: string, maxTouchPoints: number): InstallPlatform {
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1))
    return "ios";
  if (/Android/.test(userAgent)) return "android";
  return "other";
}

/** Safari puts 分享 in its toolbar; other iOS browsers keep it beside the address bar. */
export const isIosSafari = (userAgent: string) =>
  /Safari/.test(userAgent) && !/CriOS|FxiOS|EdgiOS|OPiOS|GSA\//.test(userAgent);

/**
 * What the suggestion offers: Chromium's own install sheet once the browser says the app
 * is installable, steps for iOS (which has no install API), nothing otherwise.
 */
export function installOffer(state: {
  platform: InstallPlatform;
  standalone: boolean;
  dismissed: boolean;
  canPrompt: boolean;
}): "prompt" | "ios" | null {
  if (state.standalone || state.dismissed) return null;
  if (state.platform === "android") return state.canPrompt ? "prompt" : null;
  if (state.platform === "ios") return "ios";
  return null;
}

export const installDismissedKey = "hsulab.portal.install-prompt";

/** Storage can be unavailable (private modes, blocked site data); treat that as "not dismissed". */
export function readInstallDismissed(storage: Pick<Storage, "getItem"> | undefined): boolean {
  try {
    return storage?.getItem(installDismissedKey) === "dismissed";
  } catch {
    return false;
  }
}

export function writeInstallDismissed(storage: Pick<Storage, "setItem"> | undefined) {
  try {
    storage?.setItem(installDismissedKey, "dismissed");
  } catch {
    // The suggestion simply returns on the next visit.
  }
}
