import { createPrivateKey, createPublicKey, sign, type KeyObject } from "node:crypto";
import type { Config } from "../../lib/config.ts";
import type { TrustedMemberKeys } from "./device-chain.ts";
import { ed25519Jwk, type ConnectJwk } from "./keys.ts";

/**
 * Portal's member keys (hsulab-connect PROTOCOL.md 12.35): Ed25519 keys that add a member's own
 * Passkey to the member's device chain, and sign nothing else. They are not STREAM keys. One key
 * signs; the ones it replaced stay listed for good, because the links they signed must keep verifying.
 */

export type PortalSignature = { type: "portal"; keyId: string; signature: string };

export type MemberKeys = {
  /** Null while Portal has no member key: it then signs no links. */
  sign: ((payload: Buffer) => PortalSignature) | null;
  /** The current key and every retired one, by key ID. */
  trusted: TrustedMemberKeys;
  /** The same keys as `GET /connect-bridge/stream-keys` lists them. */
  published: ConnectJwk[];
};

/** Throws when a configured key is not an Ed25519 key, so a bad value stops Portal at start. */
export function memberKeys(
  config: Pick<Config, "CONNECT_MEMBER_KEY" | "CONNECT_RETIRED_MEMBER_KEYS">,
): MemberKeys {
  const current = config.CONNECT_MEMBER_KEY ? readMemberKey(config.CONNECT_MEMBER_KEY) : null;
  const published = [
    ...(current ? [current.jwk] : []),
    ...config.CONNECT_RETIRED_MEMBER_KEYS.map(ed25519Jwk),
  ];
  return {
    sign:
      current &&
      ((payload) => ({
        type: "portal",
        keyId: current.jwk.kid,
        signature: sign(null, payload, current.key).toString("base64url"),
      })),
    trusted: new Map(published.map((jwk) => [jwk.kid, Buffer.from(jwk.x, "base64url")])),
    published,
  };
}

function readMemberKey(value: string): { key: KeyObject; jwk: ConnectJwk } {
  const key = createPrivateKey({
    key: Buffer.from(value, "base64"),
    format: "der",
    type: "pkcs8",
  });
  if (key.asymmetricKeyType !== "ed25519")
    throw new Error("CONNECT_MEMBER_KEY must be an Ed25519 key");
  return { key, jwk: ed25519Jwk(String(createPublicKey(key).export({ format: "jwk" }).x)) };
}
