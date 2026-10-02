import { getConnInfo } from "@hono/node-server/conninfo";
import { isIP } from "node:net";
import type { Context } from "hono";

/** Match the transport peer, never an address supplied by a request header. */
export function isTrustedProxy(
  peer: string | null | undefined,
  trustProxy: boolean,
  trustedProxyIps: readonly string[],
): boolean {
  return Boolean(trustProxy && peer && trustedProxyIps.includes(peer.replace(/^::ffff:/, "")));
}

/**
 * Device details stored with a session. The IP comes from the socket, or from the first
 * Cloudflare visitor headers only from an explicitly trusted socket peer.
 */
export function clientInfo(
  c: Context,
  trustProxy: boolean,
  trustedProxyIps: readonly string[] = ["127.0.0.1", "::1"],
): { userAgent: string | null; ipAddress: string | null } {
  const userAgent = c.req.header("user-agent")?.slice(0, 512) ?? null;
  let ipAddress: string | null = null;
  try {
    ipAddress = getConnInfo(c).remote.address?.replace(/^::ffff:/, "") ?? null;
  } catch {
    // No socket in tests (app.request); forwarded headers remain untrusted.
  }
  if (isTrustedProxy(ipAddress, trustProxy, trustedProxyIps)) {
    const forwarded =
      c.req.header("cf-connecting-ip") ??
      c.req.header("x-forwarded-for")?.split(",").at(-1)?.trim();
    if (forwarded && isIP(forwarded)) ipAddress = forwarded;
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
