import {
  verifyAuthenticationResponse,
  type AuthenticationResponseJSON,
} from "@simplewebauthn/server";
import { z } from "zod";
import type { Db } from "../../lib/db.ts";
import {
  chainStartPayload,
  CONNECT_KEY_PARAM,
  DEVICE_LINK_PARAM,
  parseConnectKey,
  deviceLinkRp,
  keyFingerprint,
  parseDeviceLink,
  passkeyCanSign,
  passkeyKeyId,
  type DeviceLink,
  type WebAuthnSignature,
} from "../connect-bridge/device-link.ts";

/**
 * D6 on the CLI confirm page: 「核准並加入簽名裝置」 next to 「只登入」. What the page offers
 * for a request, and the server-side check of the passkey assertion it posts back.
 */

export type LinkUnavailable =
  | "invalid"
  | "other_account"
  | "chain_exists"
  | "no_passkey"
  | "no_signing_passkey"
  | "not_here";
export type LinkOffer =
  | {
      kind: "offer";
      link: DeviceLink;
      rp: { rpId: string; origin: string };
      credentials: { id: string; transports: string[] }[];
      /** For the page: the new key, as the terminal shows it. */
      fingerprint: string;
    }
  | { kind: "unavailable"; reason: LinkUnavailable };

/**
 * null when the CLI did not ask to link a device. `connect_link` (a link the CLI built) wins
 * over `connect_key` (its new key only): from the key, Portal offers link 1 of a new chain, and
 * only when the person has a passkey and no chain is known (`connectChainCreatedAt` unset).
 * Anything else about `connect_key` (invalid, a chain exists, no passkey, another host) is a
 * plain sign-in with nothing extra on the page.
 */
export async function deviceLinkOffer(
  db: Pick<Db, "passkeyCredential" | "user">,
  params: Record<string, unknown>,
  userId: string,
  publicOrigin: string,
  pageOrigin: string,
): Promise<LinkOffer | null> {
  const raw = params[DEVICE_LINK_PARAM];
  if (raw === undefined) return chainStartOffer(db, params, userId, publicOrigin, pageOrigin);
  const link = parseDeviceLink(raw);
  if (!link) return { kind: "unavailable", reason: "invalid" };
  if (link.document.userId !== userId) return { kind: "unavailable", reason: "other_account" };
  const rp = deviceLinkRp(publicOrigin, pageOrigin);
  if (!rp) return { kind: "unavailable", reason: "not_here" };
  // Link 1 of a new chain, built by the CLI: the same rule as `connect_key`, never while a
  // chain is known (a second root would fork it).
  if (link.document.chainSeq === 1 && link.document.prevHash === "") {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { connectChainCreatedAt: true },
    });
    if (!user || user.connectChainCreatedAt) return { kind: "unavailable", reason: "chain_exists" };
  }
  const { all, signing: credentials } = await signingPasskeys(db, userId);
  if (!all) return { kind: "unavailable", reason: "no_passkey" };
  if (!credentials.length) return { kind: "unavailable", reason: "no_signing_passkey" };
  return {
    kind: "offer",
    link,
    rp,
    credentials: credentials.map((row) => ({ id: row.credentialId, transports: row.transports })),
    fingerprint: keyFingerprint(link.document.newKey.keyId),
  };
}

/**
 * The account's Passkeys that can sign for Connect (ES256 or EdDSA; Connect verifies nothing
 * else), and how many Passkeys it has at all.
 */
async function signingPasskeys(db: Pick<Db, "passkeyCredential">, userId: string) {
  const rows = await db.passkeyCredential.findMany({
    where: { userId },
    select: { credentialId: true, transports: true, publicKey: true },
  });
  return {
    all: rows.length,
    signing: rows.filter((row) => passkeyCanSign(new Uint8Array(row.publicKey))),
  };
}

async function chainStartOffer(
  db: Pick<Db, "passkeyCredential" | "user">,
  params: Record<string, unknown>,
  userId: string,
  publicOrigin: string,
  pageOrigin: string,
): Promise<LinkOffer | null> {
  const key = parseConnectKey(params[CONNECT_KEY_PARAM]);
  const rp = key && deviceLinkRp(publicOrigin, pageOrigin);
  if (!key || !rp) return null;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { connectChainCreatedAt: true },
  });
  if (!user || user.connectChainCreatedAt) return null;
  const { all, signing: credentials } = await signingPasskeys(db, userId);
  if (!all) return null;
  if (!credentials.length) return { kind: "unavailable", reason: "no_signing_passkey" };
  const link = parseDeviceLink(chainStartPayload(userId, key));
  if (!link) return null;
  return {
    kind: "offer",
    link,
    rp,
    credentials: credentials.map((row) => ({ id: row.credentialId, transports: row.transports })),
    fingerprint: keyFingerprint(key.keyId),
  };
}

const b64url = z
  .string()
  .regex(/^[A-Za-z0-9_-]*$/)
  .max(4096);
const assertionSchema = z
  .object({
    id: b64url.min(1),
    rawId: b64url.min(1),
    type: z.literal("public-key"),
    clientExtensionResults: z.record(z.string(), z.unknown()).default({}),
    response: z
      .object({
        authenticatorData: b64url.min(1),
        clientDataJSON: b64url.min(1),
        signature: b64url.min(1),
        userHandle: b64url.optional(),
      })
      .strict(),
  })
  .strict();

/** What the CLI receives with its tokens: the payload it sent and the passkey's signature. */
export type ApprovedLink = {
  payload: string;
  signature: WebAuthnSignature;
  /**
   * On an empty chain (link 1, prevHash ""), the passkey that signed becomes the chain's root
   * (PROTOCOL §12.1a): the CLI posts it with the link to `POST /api/v1/device-keys`.
   */
  passkeyRoot?: { credentialId: string; publicKey: string };
};

/**
 * Checks the posted assertion: this account's passkey that can sign (`passkeyCanSign`), the
 * link's challenge, the RP and origin, user presence and verification, not cross-origin. Null when anything is off.
 * Also advances the passkey's counter, as a sign-in would.
 */
export async function verifyLinkAssertion(
  db: Pick<Db, "passkeyCredential">,
  offer: Extract<LinkOffer, { kind: "offer" }>,
  userId: string,
  posted: string | null,
): Promise<ApprovedLink | null> {
  let json: unknown;
  try {
    json = JSON.parse(posted ?? "");
  } catch {
    return null;
  }
  const parsed = assertionSchema.safeParse(json);
  if (!parsed.success) return null;
  const response = parsed.data;
  const credential = await db.passkeyCredential.findFirst({
    where: { credentialId: response.id, userId },
  });
  // Only a passkey Connect can verify (ES256 or EdDSA) may sign, whatever the page offered.
  if (!credential || !passkeyCanSign(new Uint8Array(credential.publicKey))) return null;
  try {
    const client = JSON.parse(
      Buffer.from(response.response.clientDataJSON, "base64url").toString("utf8"),
    ) as { crossOrigin?: unknown };
    if (client.crossOrigin === true) return null;
  } catch {
    return null;
  }
  let verification;
  try {
    verification = await verifyAuthenticationResponse({
      response: response as unknown as AuthenticationResponseJSON,
      expectedChallenge: offer.link.challenge,
      expectedOrigin: offer.rp.origin,
      expectedRPID: offer.rp.rpId,
      expectedType: "webauthn.get",
      requireUserVerification: true,
      credential: {
        id: credential.credentialId,
        publicKey: new Uint8Array(credential.publicKey),
        counter: credential.counter,
        transports: credential.transports as never,
      },
    });
  } catch {
    return null;
  }
  if (!verification.verified || !verification.authenticationInfo.userVerified) return null;
  const used = await db.passkeyCredential.updateMany({
    where: { id: credential.id, userId, counter: credential.counter },
    data: { counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() },
  });
  if (used.count !== 1) return null;
  const startsChain = offer.link.document.chainSeq === 1 && offer.link.document.prevHash === "";
  return {
    payload: offer.link.payload,
    ...(startsChain && {
      passkeyRoot: {
        credentialId: credential.credentialId,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
      },
    }),
    signature: {
      type: "webauthn",
      keyId: passkeyKeyId(new Uint8Array(credential.publicKey)),
      authenticatorData: response.response.authenticatorData,
      clientDataJSON: response.response.clientDataJSON,
      signature: response.response.signature,
    },
  };
}

/** The approved link stored with a pending approval, read back when the CLI redeems its code. */
export function readApprovedLink(value: unknown): ApprovedLink | null {
  const link = value as Partial<ApprovedLink> | null | undefined;
  return link &&
    typeof link.payload === "string" &&
    link.signature &&
    link.signature.type === "webauthn" &&
    typeof link.signature.keyId === "string"
    ? (link as ApprovedLink)
    : null;
}
