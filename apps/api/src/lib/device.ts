import { getConnInfo } from "@hono/node-server/conninfo";
import type { Context } from "hono";

/**
 * Device details stored with a session. The IP comes from the socket, or from the first
 * X-Forwarded-For hop only when the portal sits behind a trusted proxy (TRUST_PROXY).
 */
export function clientInfo(
  c: Context,
  trustProxy: boolean,
): { userAgent: string | null; ipAddress: string | null } {
  const userAgent = c.req.header("user-agent")?.slice(0, 512) ?? null;
  let ipAddress: string | null = null;
  if (trustProxy) ipAddress = c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || null;
  if (!ipAddress) {
    try {
      ipAddress = getConnInfo(c).remote.address ?? null;
    } catch {
      // No socket in tests (app.request); leave it empty.
    }
  }
  return { userAgent, ipAddress: ipAddress?.replace(/^::ffff:/, "").slice(0, 64) ?? null };
}

/** "Chrome · macOS" style label from a User-Agent; good enough to recognise one's devices. */
export function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return "裝置資訊未記錄";
  const ua = userAgent;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /OPR\/|Opera/.test(ua)
      ? "Opera"
      : /Firefox\/|FxiOS/.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS/.test(ua)
          ? "Chrome"
          : /Safari\//.test(ua)
            ? "Safari"
            : null;
  const system = /iPhone|iPad|iPod/.test(ua)
    ? "iOS"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Windows/.test(ua)
          ? "Windows"
          : /CrOS/.test(ua)
            ? "ChromeOS"
            : /Linux/.test(ua)
              ? "Linux"
              : null;
  return [browser, system].filter(Boolean).join(" · ") || "其他裝置";
}
