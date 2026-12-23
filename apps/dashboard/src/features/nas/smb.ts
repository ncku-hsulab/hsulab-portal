import { isIos } from "@/lib/platform";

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

/**
 * A phone or tablet, where a desktop's steps do not apply: `ios` (its 檔案 app speaks SMB) or
 * `other`; null on a computer.
 */
export function detectHandheld(
  userAgent: string,
  maxTouchPoints: number,
  platform?: string,
): "ios" | "other" | null {
  if (isIos(userAgent, maxTouchPoints)) return "ios";
  return /android|mobile/i.test(`${platform ?? ""} ${userAgent}`) ? "other" : null;
}

export function visitorHandheld() {
  if (typeof navigator === "undefined") return null;
  const data = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData;
  return detectHandheld(navigator.userAgent, navigator.maxTouchPoints ?? 0, data?.platform);
}

/** One shared folder on one host. The host is a parameter: a folder may get a second way in. */
export type SmbTarget = { host: string; share: string };

/** Splits a UNC path such as \\10.70.0.46\home; null for anything else. */
export function parseSmbPath(path: string): SmbTarget | null {
  const match = /^\\\\([^\\/]+)\\([^\\/]+)\\?$/.exec(path.trim());
  return match ? { host: match[1]!, share: match[2]! } : null;
}

/** A plain host name or IPv4 address: no port, user, path or escape. */
const isHost = (host: string) => /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/i.test(host);
/**
 * A name that is one path segment on every system: no separators, no characters Windows
 * reserves, no control, format or unpaired surrogate characters, and not `.` or `..`.
 */
const isShareName = (share: string) =>
  share.length > 0 &&
  share.length <= 80 &&
  share === share.trim() &&
  !/^\.+$/.test(share) &&
  !/[\\/:*?"<>|]|\p{C}/u.test(share);

/** `smb://host/share` for Finder, Linux file managers and iOS; null for a name it cannot carry. */
export function smbUrl({ host, share }: SmbTarget): string | null {
  return isHost(host) && isShareName(share) ? `smb://${host}/${encodeURIComponent(share)}` : null;
}

/** `\\host\share` for Windows, which takes the name as it is; null as for `smbUrl`. */
export function uncPath({ host, share }: SmbTarget): string | null {
  return isHost(host) && isShareName(share) ? `\\\\${host}\\${share}` : null;
}
