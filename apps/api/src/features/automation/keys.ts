import { createHash, createPublicKey, verify } from "node:crypto";
import { z } from "@hono/zod-openapi";
import { isCanonical, parseStrict } from "../../../../../packages/connect-jcs.ts";

/*
 * Automation test accounts (approved 2026-12-04): an account the CLI signs in as with a
 * registered Ed25519 key, so end-to-end tests run without a person pressing a Passkey. The
 * private key stays on the machine that runs the tests; Portal keeps only the public key.
 * Contract: side-session note automation-account-contracts.md, mirrored in docs/CLI-AUTH.md.
 */

export const LOGIN_TYPE = "hsulab.automation-login/1";
export const AUTOMATION_GRANT = "urn:hsulab:params:oauth:grant-type:automation-key";
/** A key sign-in lasts half a day; tests sign in again rather than keep a month-long session. */
export const AUTOMATION_SESSION_SECONDS = 12 * 3600;
export const CHALLENGE_SECONDS = 60;
const ISSUED_SKEW_MS = 2 * 60_000;
const MAX_ASSERTION_CHARS = 2048;

export const keyIdPattern = /^sha256:[0-9a-f]{64}$/;

/** base64url of the raw 32-byte Ed25519 public key, as `hsulab automation keygen` prints it. */
export const publicKeyField = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .openapi({ description: "base64url (no padding) of the raw 32-byte Ed25519 public key." });

const decodeStrict = (value: string): Buffer | null => {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1) return null;
  const bytes = Buffer.from(value, "base64url");
  return bytes.toString("base64url") === value ? bytes : null;
};

/** The raw key and its ID, or null when it is not a usable Ed25519 public key. */
export function parsePublicKey(encoded: string): { raw: Buffer; keyId: string } | null {
  const raw = decodeStrict(encoded);
  if (raw?.length !== 32) return null;
  try {
    createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: encoded }, format: "jwk" });
  } catch {
    return null;
  }
  return { raw, keyId: keyIdOf(raw) };
}

export const keyIdOf = (raw: Uint8Array) =>
  `sha256:${createHash("sha256").update(raw).digest("hex")}`;

const timestamp = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
const loginSchema = z
  .object({
    type: z.literal(LOGIN_TYPE),
    origin: z.string().max(200),
    username: z.string().max(64),
    keyId: z.string().regex(keyIdPattern),
    challenge: z.string().max(200),
    issuedAt: timestamp,
  })
  .strict();
export type LoginDocument = z.infer<typeof loginSchema>;

/**
 * Reads the signed login document: canonical JSON of exactly the contract's fields. Null when it
 * is not, so every failure answers the same `invalid_grant`.
 */
export function readLoginDocument(assertion: string): { bytes: Buffer; doc: LoginDocument } | null {
  if (assertion.length > MAX_ASSERTION_CHARS) return null;
  const bytes = decodeStrict(assertion);
  if (!bytes?.length || !isCanonical(bytes)) return null;
  let raw: unknown;
  try {
    raw = parseStrict(bytes.toString("utf8"));
  } catch {
    return null;
  }
  const parsed = loginSchema.safeParse(raw);
  return parsed.success ? { bytes, doc: parsed.data } : null;
}

/** Whether `issuedAt` is a real second within two minutes of `now`. */
export function issuedRecently(issuedAt: string, now: Date): boolean {
  const time = Date.parse(issuedAt);
  return (
    Number.isFinite(time) &&
    new Date(time).toISOString().replace(".000Z", "Z") === issuedAt &&
    Math.abs(time - now.getTime()) <= ISSUED_SKEW_MS
  );
}

/** Ed25519 over the document bytes with the stored raw key. */
export function signatureValid(raw: Uint8Array, bytes: Buffer, signature: string): boolean {
  const sig = decodeStrict(signature);
  if (sig?.length !== 64) return false;
  try {
    const key = createPublicKey({
      key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(raw).toString("base64url") },
      format: "jwk",
    });
    return verify(null, bytes, key, sig);
  } catch {
    return false;
  }
}
