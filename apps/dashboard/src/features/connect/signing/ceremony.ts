import { getPasskeys } from "@/api/client";
import type { DeviceChain, DeviceKey } from "../api/types";
import { activePasskeys } from "../signing-devices/active-signers";
import { fromBase64Url, keyIdOf, toBase64Url } from "./bytes";
import { ownerChain, SigningError } from "./document";

/** The signature object of PROTOCOL.md §3.1 for a passkey. */
export type WebAuthnSignature = {
  type: "webauthn";
  keyId: string;
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
};
/** A browser session key's signature (PROTOCOL.md 12.3.3), or another device's (any type). */
export type OtherSignature = { type: string; keyId: string; signature?: string };
export type Envelope = {
  payload: string;
  signatures: (WebAuthnSignature | OtherSignature)[];
  /** Device-link chains: the draft's proof as sent, or the complete owner chain. */
  chains?: unknown[];
};

/** A passkey of the person's signer chain, ready for `allowCredentials`. */
export type ChainPasskey = { keyId: string; credentialId?: string; label: string };

/** The Passkeys of the chain that sign now. */
export async function chainPasskeys(keys: DeviceKey[]): Promise<ChainPasskey[]> {
  return Promise.all(
    activePasskeys({ keys }, await getPasskeys()).map(async (key) => ({
      keyId: await keyIdOf(key.publicKey),
      credentialId: key.credentialId ?? undefined,
      label: key.label,
    })),
  );
}

/**
 * The `chains` member of a document the dashboard signs (Connect PROTOCOL.md 12.27). By default
 * the prefix that proves every active Passkey (the longest `proofLength` among them), so the
 * proof does not grow with the person's machines. An enrollment approval extends the chain head,
 * so `whole` gives every entry, sorted by `chainSeq` (T-B6). The whole chain is replayed either
 * way, so a gap or a fork stops here.
 */
export async function ownerChainProof(
  chain: Pick<DeviceChain, "userId" | "links" | "keys">,
  { whole = false } = {},
): Promise<unknown[]> {
  if (chain.links.length === 0) return [];
  const { links } = await ownerChain(chain.userId, chain.links);
  if (whole) return [{ links }];
  const length = Math.max(
    0,
    ...chain.keys
      .filter((key) => key.kind === "PASSKEY" && !key.revokedAt)
      .map((key) => key.proofLength),
  );
  return [{ links: length > 0 ? links.slice(0, length) : links }];
}

/**
 * A person's Portal passkeys, for a signature on an empty chain (a chain root, or the first
 * device link): the key ID is `sha256:` of the COSE key Portal stores (CONNECT-BRIDGE.md).
 */
export async function portalChainPasskeys(
  passkeys: { credentialId: string; publicKey: string; nickname: string | null }[],
): Promise<(ChainPasskey & { publicKey: string })[]> {
  return Promise.all(
    passkeys.map(async (passkey) => ({
      keyId: await keyIdOf(passkey.publicKey),
      credentialId: passkey.credentialId,
      publicKey: passkey.publicKey,
      label: passkey.nickname ?? "Passkey",
    })),
  );
}

export class CeremonyCancelled extends Error {}

const UP = 0x01;
const UV = 0x04;

/**
 * Asks for the passkey signature over `challengeBytes` (SHA-256 of the canonical payload). It
 * must be called directly from the click handler, with everything prepared beforehand: WebKit
 * shows the passkey sheet only while the click's user activation lasts (passkey-challenge.ts).
 */
export function requestSignature(
  challengeBytes: Uint8Array,
  chain: ChainPasskey[],
  {
    otherDevice = false,
  }: {
    /** Lead with another device's Passkey (a phone, by QR) rather than this computer's. */
    otherDevice?: boolean;
  } = {},
): Promise<WebAuthnSignature> {
  if (typeof PublicKeyCredential === "undefined" || !window.isSecureContext)
    return Promise.reject(
      new SigningError("unsupported", "此瀏覽器不支援 Passkey 簽署，請改用其他瀏覽器。"),
    );
  // Every signer Passkey, each also on another device (hybrid): the browser's sheet lets the
  // person pick any of them, or a phone, instead of going straight to this computer's own.
  const allow = chain
    .filter((key) => key.credentialId)
    .map((key) => ({
      type: "public-key" as const,
      id: fromBase64Url(key.credentialId!) as BufferSource,
      transports: ["internal", "hybrid", "usb", "nfc", "ble"] as AuthenticatorTransport[],
    }));
  // An empty list would let the browser offer any Passkey, a removed one too.
  if (allow.length === 0)
    return Promise.reject(
      new SigningError("not_in_chain", "還沒有能簽署的 Passkey，請先新增或開啟一把。"),
    );
  const pending = navigator.credentials.get({
    publicKey: {
      challenge: challengeBytes as BufferSource,
      allowCredentials: allow,
      userVerification: "required",
      timeout: 60_000,
      // WebAuthn hints (Chrome 128+): ignored where unsupported, where the sheet still offers both.
      ...(otherDevice ? { hints: ["hybrid"] } : {}),
    } as PublicKeyCredentialRequestOptions,
  });
  return pending.then(
    (credential) => toSignature(credential, chain),
    (failure: unknown) => {
      if (failure instanceof DOMException && failure.name === "NotAllowedError")
        throw new CeremonyCancelled();
      throw new SigningError("ceremony_failed", "Passkey 沒有完成簽署，沒有任何變更。");
    },
  );
}

function toSignature(credential: Credential | null, chain: ChainPasskey[]): WebAuthnSignature {
  if (!(credential instanceof PublicKeyCredential))
    throw new SigningError("ceremony_failed", "沒有取得 Passkey 簽署，請再試一次。");
  const response = credential.response as AuthenticatorAssertionResponse;
  const authenticatorData = new Uint8Array(response.authenticatorData);
  const flags = authenticatorData[32] ?? 0;
  if (!(flags & UP) || !(flags & UV))
    throw new SigningError(
      "webauthn_user_verification_missing",
      "Passkey 沒有確認是你本人，請再試一次。",
    );
  const rawId = toBase64Url(credential.rawId);
  const key = chain.find((entry) => entry.credentialId === rawId);
  if (!key) throw new SigningError("not_in_chain", "這把 Passkey 還沒開啟簽署。");
  return {
    type: "webauthn",
    keyId: key.keyId,
    authenticatorData: toBase64Url(authenticatorData),
    clientDataJSON: toBase64Url(response.clientDataJSON),
    signature: toBase64Url(response.signature),
  };
}
