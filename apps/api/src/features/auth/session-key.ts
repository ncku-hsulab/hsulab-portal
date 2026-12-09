import { createHash, createPublicKey } from "node:crypto";
import { z } from "@hono/zod-openapi";
import { isCanonical, parseStrict } from "../../../../../packages/connect-jcs.ts";

/**
 * `hsulab.session-key/1` (hsulab-connect PROTOCOL.md §12.3.2): the browser's own P-256 key,
 * authorized by the Passkey assertion that signs the person in (or re-verifies them). The
 * WebAuthn challenge is then base64url(SHA-256(JCS(document))) instead of Portal's stored
 * challenge, which the document carries as `nonce`. Portal only checks the document and the
 * assertion: it stores nothing new and returns nothing new. The browser keeps the signed
 * document and registers it with Connect itself.
 */

export const SESSION_KEY_TYPE = "hsulab.session-key/1";
const MAX_CHARS = 2048;
const ISSUED_SKEW_MS = 2 * 60_000;
const MAX_LIFETIME_MS = 30 * 86_400_000;

/** base64url of the canonical JCS bytes of a `hsulab.session-key/1` document. */
export const sessionKeyField = z
  .string()
  .min(1)
  .max(MAX_CHARS)
  .regex(/^[A-Za-z0-9_-]+$/)
  .openapi({
    description:
      "Optional. base64url of the canonical JCS bytes of a `hsulab.session-key/1` document; the assertion's challenge is then base64url(SHA-256(those bytes)) and the document's nonce is this challenge's value.",
  });

const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
const documentSchema = z
  .object({
    type: z.literal(SESSION_KEY_TYPE),
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
    keyId: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    label: z
      .string()
      .min(1)
      .max(80)
      .refine((value) => !/[\p{C}\p{Zl}\p{Zp}]/u.test(value), "control characters"),
    nonce: z.string().min(1).max(200),
    issuedAt: timestamp,
    expiresAt: timestamp,
  })
  .strict();
export type SessionKeyDocument = z.infer<typeof documentSchema>;

export type SessionKeyFailure =
  | "malformed"
  | "not_canonical"
  | "invalid_document"
  | "wrong_nonce"
  | "not_recent"
  | "bad_expiry"
  | "bad_key"
  | "key_id_mismatch";

export type SessionKeyCheck =
  | { ok: true; document: SessionKeyDocument; challenge: string }
  | { ok: false; reason: SessionKeyFailure };

const decodeStrict = (value: string) => {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) return null;
  const bytes = Buffer.from(value, "base64url");
  return bytes.toString("base64url") === value ? bytes : null;
};

/** A time in the document's exact form, or NaN (also for impossible dates like 02-30). */
function parseTime(value: string): number {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString().replace(".000Z", "Z") === value
    ? time
    : Number.NaN;
}

/** Whether 65 bytes are an uncompressed point on P-256. */
export function isP256Point(point: Buffer): boolean {
  if (point.length !== 65 || point[0] !== 0x04) return false;
  try {
    createPublicKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: point.subarray(1, 33).toString("base64url"),
        y: point.subarray(33).toString("base64url"),
      },
      format: "jwk",
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Checks a session-key document against the challenge Portal issued (`nonce`), the clock and
 * the end of the session it will belong to. On success, `challenge` is the WebAuthn challenge
 * the assertion must sign.
 */
export function checkSessionKey(
  encoded: string,
  expected: { nonce: string; now: Date; sessionExpiresAt: Date },
): SessionKeyCheck {
  const fail = (reason: SessionKeyFailure): SessionKeyCheck => ({ ok: false, reason });
  if (encoded.length > MAX_CHARS) return fail("malformed");
  const bytes = decodeStrict(encoded);
  if (!bytes?.length) return fail("malformed");
  if (!isCanonical(bytes)) return fail("not_canonical");
  let raw: unknown;
  try {
    raw = parseStrict(bytes.toString("utf8"));
  } catch {
    return fail("not_canonical");
  }
  const parsed = documentSchema.safeParse(raw);
  if (!parsed.success) return fail("invalid_document");
  const document = parsed.data;
  if (document.nonce !== expected.nonce) return fail("wrong_nonce");
  const issuedAt = parseTime(document.issuedAt);
  const expiresAt = parseTime(document.expiresAt);
  if (!Number.isFinite(issuedAt) || Math.abs(issuedAt - expected.now.getTime()) > ISSUED_SKEW_MS)
    return fail("not_recent");
  if (
    !Number.isFinite(expiresAt) ||
    expiresAt <= issuedAt ||
    expiresAt > issuedAt + MAX_LIFETIME_MS ||
    expiresAt > expected.sessionExpiresAt.getTime()
  )
    return fail("bad_expiry");
  const point = decodeStrict(document.publicKey);
  if (!point || !isP256Point(point)) return fail("bad_key");
  if (document.keyId !== `sha256:${createHash("sha256").update(point).digest("hex")}`)
    return fail("key_id_mismatch");
  return {
    ok: true,
    document,
    challenge: createHash("sha256").update(bytes).digest("base64url"),
  };
}

/**
 * The WebAuthn challenge a document commits to when its `nonce` is the issued challenge, even if
 * the rest of the document is refused. Re-verification uses it to accept the assertion as a plain
 * 確認是你本人 and skip only the re-bind; null when the document does not name this challenge.
 */
export function sessionKeyNonceChallenge(encoded: string, nonce: string): string | null {
  if (encoded.length > MAX_CHARS) return null;
  const bytes = decodeStrict(encoded);
  if (!bytes?.length) return null;
  let raw: unknown;
  try {
    raw = parseStrict(bytes.toString("utf8"));
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null || (raw as { nonce?: unknown }).nonce !== nonce)
    return null;
  return createHash("sha256").update(bytes).digest("base64url");
}
