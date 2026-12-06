/** The desktop systems whose address form differs (Windows takes a UNC path). */
export type DesktopOs = "windows" | "macos" | "linux";

/**
 * The visitor's desktop system, from User-Agent Client Hints when the browser has them and
 * the User-Agent string otherwise; Windows when neither says (most lab machines).
 */
export function detectDesktopOs(userAgent: string, platform?: string): DesktopOs {
  const hint = `${platform ?? ""} ${userAgent}`.toLowerCase();
  if (/mac|iphone|ipad/.test(hint)) return "macos";
  if (/linux|x11|ubuntu|cros|android/.test(hint) && !/windows/.test(hint)) return "linux";
  return "windows";
}

/** Reads navigator once; outside a browser (tests, server render) it is Windows. */
export function visitorDesktopOs(): DesktopOs {
  if (typeof navigator === "undefined") return "windows";
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return detectDesktopOs(navigator.userAgent, data?.platform);
}

/** Splits a UNC path such as \\10.70.0.46\home; null for anything else. */
export function parseSmbPath(path: string): { host: string; share: string } | null {
  const match = /^\\\\([^\\/]+)\\([^\\/]+)\\?$/.exec(path.trim());
  return match ? { host: match[1]!, share: match[2]! } : null;
}

/**
 * The share's address as the visitor's system takes it: `\\host\share` in Windows' 檔案總管,
 * `smb://host/share` in Finder and Linux file managers. The steps are in 說明 › 掛載 NAS 資料夾.
 */
export function smbAddress(os: DesktopOs, target: { host: string; share: string }): string {
  return os === "windows"
    ? `\\\\${target.host}\\${target.share}`
    : `smb://${target.host}/${target.share}`;
}
