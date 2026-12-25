import { createPrivateKey, createPublicKey, sign, type KeyObject } from "node:crypto";
import type { Config } from "../../lib/config.ts";
import type { TrustedMemberKeys } from "./device-chain.ts";
import { ed25519Jwk, type ConnectJwk } from "./keys.ts";

/**
 * Portal's member keys (hsulab-connect PROTOCOL.md 12.36): Ed25519 keys that add a member's own
 * Passkey to the member's device chain, and sign nothing else. They are not STREAM keys.
 * CONNECT_MEMBER_PUBLIC_KEYS lists every key that verifiers may trust; CONNECT_MEMBER_KEY is the one that signs.
 */

export type PortalSignature = { type: "portal"; keyId: string; signature: string };

export type MemberKeys = {
  /** Null without CONNECT_MEMBER_KEY: Portal then signs no links. */
  sign: ((payload: Buffer) => PortalSignature) | null;
  /** Every listed key, by key ID. */
  trusted: TrustedMemberKeys;
  /** The same keys as `GET /connect-bridge/stream-keys` lists them. */
  published: ConnectJwk[];
};

/**
 * Throws, so a bad value stops Portal at start, when the private key is not an Ed25519 key or is not
 * listed: verifiers would refuse every link it signs.
 */
export function memberKeys(
  config: Pick<Config, "CONNECT_MEMBER_KEY" | "CONNECT_MEMBER_PUBLIC_KEYS">,
): MemberKeys {
  const published = [...new Set(config.CONNECT_MEMBER_PUBLIC_KEYS)].map(ed25519Jwk);
  const trusted = new Map(published.map((jwk) => [jwk.kid, Buffer.from(jwk.x, "base64url")]));
  if (!config.CONNECT_MEMBER_KEY) return { sign: null, trusted, published };

  const key = readMemberKey(config.CONNECT_MEMBER_KEY);
  const keyId = ed25519Jwk(String(createPublicKey(key).export({ format: "jwk" }).x)).kid;
  if (!trusted.has(keyId))
    throw new Error("CONNECT_MEMBER_PUBLIC_KEYS must list the public key of CONNECT_MEMBER_KEY");
  return {
    sign: (payload) => ({
      type: "portal",
      keyId,
      signature: sign(null, payload, key).toString("base64url"),
    }),
    trusted,
    published,
  };
}

function readMemberKey(value: string): KeyObject {
  const key = createPrivateKey({
    key: Buffer.from(value, "base64"),
    format: "der",
    type: "pkcs8",
  });
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("CONNECT_MEMBER_KEY must be an Ed25519 key");
  return key;
}
