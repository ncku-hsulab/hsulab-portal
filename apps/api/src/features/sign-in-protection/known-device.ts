import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Config } from "../../lib/config.ts";

/**
 * A first-party cookie set after a successful sign-in (members and guests): this browser
 * skips the Turnstile challenge next time. It grants nothing else; per-address and
 * per-account limits still apply.
 */
const KNOWN_DEVICE_DAYS = 180;
const cookieName = (origin: string) =>
  origin.startsWith("https:") ? "__Host-hsulab_known" : "hsulab_known_dev";
const sign = (config: Pick<Config, "OTP_SECRET">, payload: string) =>
  createHmac("sha256", createHmac("sha256", config.OTP_SECRET).update("known-device").digest())
    .update(payload)
    .digest("base64url");

export function isKnownDevice(c: Context, config: Pick<Config, "OTP_SECRET" | "PUBLIC_ORIGIN">) {
  const [id, expires, mac] = getCookie(c, cookieName(config.PUBLIC_ORIGIN))?.split(".") ?? [];
  if (!id || !expires || !mac || Number(expires) * 1000 < Date.now()) return false;
  const expected = Buffer.from(sign(config, `${id}.${expires}`));
  const given = Buffer.from(mac);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function rememberDevice(c: Context, config: Pick<Config, "OTP_SECRET" | "PUBLIC_ORIGIN">) {
  const expires = Math.floor(Date.now() / 1000) + KNOWN_DEVICE_DAYS * 86_400;
  const id = randomBytes(12).toString("base64url");
  setCookie(
    c,
    cookieName(config.PUBLIC_ORIGIN),
    `${id}.${expires}.${sign(config, `${id}.${expires}`)}`,
    {
      path: "/",
      httpOnly: true,
      secure: config.PUBLIC_ORIGIN.startsWith("https:"),
      sameSite: "Lax",
      maxAge: KNOWN_DEVICE_DAYS * 86_400,
    },
  );
}
