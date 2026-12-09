import { canonicalBytes, type JsonObject } from "@/lib/connect-jcs";
import { fromBase64Url, hex, sha256, toBase64Url } from "../signing/bytes";
import { policyTime } from "../signing/document";
import type { SessionRecord } from "./store";
import { RECENT_SIGN_IN_MS } from "../../../../../../packages/recent-sign-in.ts";

export const SESSION_KEY_TYPE = "hsulab.session-key/1";
/** A delegation lasts as long as a sign-in: 30 days (PROTOCOL.md 12.3.2). */
export const SESSION_LIFETIME_MS = 30 * 24 * 3600_000;

/** A session key signs a high-risk change only this long after its sign-in (12.3.3): the shared window. */
export const HIGH_RISK_WINDOW_MS = RECENT_SIGN_IN_MS;

/** A new non-extractable P-256 key, with its public point and key ID. */
export async function newSessionKey(label: string): Promise<SessionRecord> {
  const keyPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
  ]);
  const point = new Uint8Array(await crypto.subtle.exportKey("raw", keyPair.publicKey));
  return {
    keyPair,
    point: toBase64Url(point),
    keyId: `sha256:${hex(await sha256(point))}`,
    label,
  };
}

/** The delegation document for `record`, bound to the server's challenge `nonce`. */
export function delegationDocument(
  record: SessionRecord,
  nonce: string,
  now = new Date(),
  notAfter?: Date,
): JsonObject {
  // A re-bind may not outlive the session it belongs to; seconds are cut, so it never does.
  const end = Math.min(now.getTime() + SESSION_LIFETIME_MS, notAfter?.getTime() ?? Infinity);
  return {
    type: SESSION_KEY_TYPE,
    publicKey: record.point,
    keyId: record.keyId,
    label: record.label,
    nonce,
    issuedAt: policyTime(now),
    expiresAt: policyTime(new Date(end)),
  };
}

/** The canonical bytes and the WebAuthn challenge (base64url SHA-256) of a delegation. */
export async function delegationChallenge(document: JsonObject) {
  const bytes = canonicalBytes(document);
  return { payload: toBase64Url(bytes), challenge: toBase64Url(await sha256(bytes)) };
}

/** ECDSA P-256 over SHA-256; WebCrypto returns r‖s, the `p256` signature form. */
export async function signWithSessionKey(record: SessionRecord, payload: string) {
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    record.keyPair.privateKey,
    fromBase64Url(payload) as BufferSource,
  );
  return { type: "p256" as const, keyId: record.keyId, signature: toBase64Url(signature) };
}

/** 「Safari · Mac」, 「HsuLab App · iPhone」: how this browser is listed as a signing device. */
export function browserLabel(
  nav: Pick<Navigator, "userAgent"> = navigator,
  standalone = isStandalone(),
) {
  const ua = nav.userAgent;
  const platform = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X/.test(ua)
          ? "Mac"
          : /Windows/.test(ua)
            ? "Windows"
            : /Linux/.test(ua)
              ? "Linux"
              : "這台裝置";
  if (standalone) return `HsuLab App · ${platform}`;
  const browser = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua) || /CriOS\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "瀏覽器";
  return `${browser} · ${platform}`;
}

function isStandalone() {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia?.("(display-mode: standalone)").matches === true ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** Whether a session key may still sign a high-risk change (10 minutes after its sign-in). */
export const withinHighRiskWindow = (issuedAt: string | undefined, now = Date.now()) =>
  issuedAt !== undefined && now - Date.parse(issuedAt) <= HIGH_RISK_WINDOW_MS;
