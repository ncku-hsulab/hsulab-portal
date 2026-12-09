import { decodeCredentialPublicKey } from "@simplewebauthn/server/helpers";
import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../app-routes/gateway-config.ts";
import { isCanonical, parseStrict } from "../../../../../packages/connect-jcs.ts";

/**
 * D6: approving a new CLI device into the person's signer chain with a passkey on the
 * `hsulab auth login` confirm page. The CLI builds the `hsulab.device-link/1` document (it
 * knows its new key and, from Connect, the chain head) and sends its canonical bytes with the
 * authorization request. Portal shows what it adds, asks the passkey to sign
 * `base64url(SHA-256(payload))` with user verification, checks the assertion, and hands the
 * signature object back to the CLI with its tokens. The CLI then posts the envelope to
 * Connect (`POST /device-keys`). Portal never stores the chain and cannot add a key on its
 * own: hsulabd and Connect verify the signature against the chain.
 */

export const DEVICE_LINK_TYPE = "hsulab.device-link/1";
/** The authorization request parameter carrying base64url(JCS(document)). */
export const DEVICE_LINK_PARAM = "connect_link";
const MAX_PAYLOAD_CHARS = 4096;

/** Production RP and origin (hsulab-connect PROTOCOL.md §12.1 Q7). */
export const CONNECT_RP_ID = "portal.hsulab.net";
export const CONNECT_RP_ORIGIN = "https://portal.hsulab.net";
const LOOPBACK = new Set(["localhost", "127.0.0.1"]);

const b64url = /^[A-Za-z0-9_-]+$/;
const printable = z
  .string()
  .min(1)
  .max(80)
  .refine((value) => !/[\p{C}\p{Zl}\p{Zp}]/u.test(value), "control characters");

const newKeySchema = z
  .object({
    keyId: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    type: z.literal("ed25519"),
    publicKey: z.string().regex(b64url),
    label: printable.optional(),
  })
  .strict();
const documentSchema = z
  .object({
    type: z.literal(DEVICE_LINK_TYPE),
    userId: z.uuid(),
    // The root (0) signs itself; a passkey only ever approves a later link. On an empty chain
    // the passkey that signs link 1 becomes the root (PROTOCOL §12.1a): prevHash is then "".
    chainSeq: z.number().int().min(1).max(10_000),
    prevHash: z.union([z.literal(""), z.string().regex(/^[A-Za-z0-9_-]{43}$/)]),
    newKey: newKeySchema,
    /** The X25519 Noise static key of the new CLI device (32 bytes, Q4); required for Ed25519. */
    noiseKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    label: printable,
  })
  .strict()
  .refine(
    (doc) => doc.prevHash !== "" || doc.chainSeq === 1,
    "an empty prevHash only starts a chain",
  );
export type DeviceLinkDocument = z.infer<typeof documentSchema>;

export type DeviceLink = {
  /** base64url of the canonical bytes, as the CLI sent it. */
  payload: string;
  document: DeviceLinkDocument;
  /** base64url(SHA-256(payload bytes)), the WebAuthn challenge. */
  challenge: string;
};

const decodeStrict = (value: string) => {
  if (!b64url.test(value) || value.length % 4 === 1) return null;
  const bytes = Buffer.from(value, "base64url");
  return bytes.toString("base64url") === value ? bytes : null;
};

export const deviceLinkChallenge = (payloadBytes: Buffer) =>
  createHash("sha256").update(payloadBytes).digest("base64url");

/** The CLI's device-link request, or null when it is not a valid, canonical CLI link. */
export function parseDeviceLink(raw: unknown): DeviceLink | null {
  if (typeof raw !== "string" || raw.length > MAX_PAYLOAD_CHARS) return null;
  const bytes = decodeStrict(raw);
  if (!bytes || !isCanonical(bytes)) return null;
  let parsed: unknown;
  try {
    parsed = parseStrict(bytes.toString("utf8"));
  } catch {
    return null;
  }
  const document = documentSchema.safeParse(parsed);
  if (!document.success) return null;
  const key = decodeStrict(document.data.newKey.publicKey);
  if (!key || key.length !== 32) return null;
  if (document.data.newKey.keyId !== `sha256:${createHash("sha256").update(key).digest("hex")}`)
    return null;
  if (decodeStrict(document.data.noiseKey)?.length !== 32) return null;
  return { payload: raw, document: document.data, challenge: deviceLinkChallenge(bytes) };
}

/**
 * The authorization request parameter a CLI sends when it cannot build a device link itself
 * (before sign-in it knows neither the user nor the chain): base64url(JCS({label, noiseKey,
 * publicKey})) of its new key. Portal builds link 1 of a new chain from it when the person has
 * a passkey and no chain yet (PROTOCOL §12.1a, D6).
 */
export const CONNECT_KEY_PARAM = "connect_key";
const MAX_KEY_CHARS = 512;

const connectKeySchema = z
  .object({
    publicKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    noiseKey: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    label: printable,
  })
  .strict();
export type ConnectKey = z.infer<typeof connectKeySchema> & { keyId: string };

/** The CLI's new key, or null unless it is canonical, exact and complete. */
export function parseConnectKey(raw: unknown): ConnectKey | null {
  if (typeof raw !== "string" || raw.length > MAX_KEY_CHARS) return null;
  const bytes = decodeStrict(raw);
  if (!bytes || !isCanonical(bytes)) return null;
  let parsed: unknown;
  try {
    parsed = parseStrict(bytes.toString("utf8"));
  } catch {
    return null;
  }
  const key = connectKeySchema.safeParse(parsed);
  if (!key.success) return null;
  const raw32 = decodeStrict(key.data.publicKey);
  if (raw32?.length !== 32 || decodeStrict(key.data.noiseKey)?.length !== 32) return null;
  return {
    ...key.data,
    keyId: `sha256:${createHash("sha256").update(raw32).digest("hex")}`,
  };
}

/** Link 1 of a new chain for `userId`, as canonical bytes in base64url (parseDeviceLink input). */
export function chainStartPayload(userId: string, key: ConnectKey): string {
  const document = {
    type: DEVICE_LINK_TYPE,
    userId,
    chainSeq: 1,
    prevHash: "",
    newKey: { keyId: key.keyId, type: "ed25519", publicKey: key.publicKey, label: key.label },
    noiseKey: key.noiseKey,
    label: key.label,
  };
  return Buffer.from(canonicalJson(document), "utf8").toString("base64url");
}

/** `sha256:…` of a passkey's COSE_Key bytes, as stored (PROTOCOL.md §2). */
export const passkeyKeyId = (cosePublicKey: Uint8Array) =>
  `sha256:${createHash("sha256").update(cosePublicKey).digest("hex")}`;

/** The new key's fingerprint as the CLI prints it: the first 16 hex digits in groups of four. */
export const keyFingerprint = (keyId: string) =>
  (keyId.slice("sha256:".length, "sha256:".length + 16).match(/.{4}/g) ?? []).join(" ");

/**
 * The RP ID and origin passkeys sign device links for: portal.hsulab.net only. A local
 * development Portal (loopback PUBLIC_ORIGIN) uses its own host and the page's origin, which
 * no release hsulabd accepts. Anything else (a staging host) has no device linking.
 */
export function deviceLinkRp(
  publicOrigin: string,
  pageOrigin: string,
): { rpId: string; origin: string } | null {
  const portal = new URL(publicOrigin);
  if (LOOPBACK.has(portal.hostname) && LOOPBACK.has(new URL(pageOrigin).hostname))
    return { rpId: portal.hostname, origin: new URL(pageOrigin).origin };
  return publicOrigin === CONNECT_RP_ORIGIN && new URL(pageOrigin).origin === CONNECT_RP_ORIGIN
    ? { rpId: CONNECT_RP_ID, origin: CONNECT_RP_ORIGIN }
    : null;
}

/** What goes into the envelope's `signatures` (PROTOCOL.md §3.1). */
export type WebAuthnSignature = {
  type: "webauthn";
  keyId: string;
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
};

/** COSE algorithms Connect verifies (PROTOCOL §2): ES256 (-7) and EdDSA (-8). */
const SIGNING_ALGORITHMS = new Set([-7, -8]);

/**
 * Whether a stored Passkey (its COSE public key) can sign Connect documents. Passkeys made with
 * other algorithms (RS256, ML-DSA) still sign in, but cannot approve or root a signing chain.
 */
export function passkeyCanSign(publicKey: Uint8Array): boolean {
  try {
    return SIGNING_ALGORITHMS.has(
      Number(decodeCredentialPublicKey(new Uint8Array(publicKey)).get(3)),
    );
  } catch {
    return false;
  }
}

/**
 * The `passkeyKeyIds` of a person (P1 `users[].passkeyKeyIds`, and the web terminal's trust
 * anchors): the key IDs of the passkeys that can sign for Connect, unique and sorted. [] when none.
 * Every caller uses this one list, so the directory and the anchors never disagree.
 */
export function signingPasskeyKeyIds(cosePublicKeys: readonly Uint8Array[]): string[] {
  return [...new Set(cosePublicKeys.filter(passkeyCanSign).map(passkeyKeyId))].sort();
}
