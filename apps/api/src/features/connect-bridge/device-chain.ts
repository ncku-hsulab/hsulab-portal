import { parseAuthenticatorData, verifySignature } from "@simplewebauthn/server/helpers";
import { createHash, createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import {
  canonicalBytes,
  isObject,
  parseStrict,
  type JsonObject,
} from "../../../../../packages/connect-jcs.ts";
import {
  CONNECT_RP_ID,
  CONNECT_RP_ORIGIN,
  DEVICE_LINK_TYPE,
  deviceLinkChallenge,
  passkeyCanSign,
  passkeyKeyId,
} from "./device-link.ts";

/**
 * A member's device chain, replayed as the Go library does (hsulab-connect-protocol `pkg/policy`:
 * device.go, passkeyroot.go, approval.go, portallink.go). The names and the error codes are the same
 * there. One difference: here a chain always starts with a Passkey (PROTOCOL.md 12.1c).
 */

/** Why an entry does not extend the chain. */
export class ChainError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export type SigningKey = { type: "webauthn" | "ed25519"; bytes: Uint8Array };
/** A key of the chain and the entry that added it (0 is the root). */
type Signer = SigningKey & { position: number };
/** Portal's member keys by key ID (12.35). They sign links that add a Passkey, and nothing else. */
export type TrustedMemberKeys = ReadonlyMap<string, Uint8Array>;

export type DeviceChain = {
  userId: string;
  length: number;
  /** The hash of the last entry; empty for an empty chain and after an implicit root. */
  head: string;
  /** The Passkey that names the chain. */
  rootKeyId: string;
  /** An implicit root is not proven until the next entry, which it must sign itself. */
  rootPending: boolean;
  /** The keys that may sign the next entry. */
  signers: ReadonlyMap<string, Signer>;
  /** MACHINE keys are in the chain but sign nothing. */
  machines: ReadonlySet<string>;
};

export const emptyChain = (userId: string): DeviceChain => ({
  userId,
  length: 0,
  head: "",
  rootKeyId: "",
  rootPending: false,
  signers: new Map(),
  machines: new Set(),
});

const ed25519Signature = z.strictObject({
  type: z.literal("ed25519"),
  keyId: z.string(),
  signature: z.string(),
});
const webauthnSignature = ed25519Signature.extend({
  type: z.literal("webauthn"),
  authenticatorData: z.string(),
  clientDataJSON: z.string(),
});
const portalSignature = ed25519Signature.extend({ type: z.literal("portal") });
/** A signature by a member's own key. */
export const keySignature = z.discriminatedUnion("type", [ed25519Signature, webauthnSignature]);
const entrySignature = z.discriminatedUnion("type", [
  ed25519Signature,
  webauthnSignature,
  portalSignature,
]);
type EntrySignature = z.infer<typeof entrySignature>;
const envelope = z.strictObject({
  payload: z.string(),
  // A nil Go slice encodes as null.
  signatures: z
    .array(entrySignature)
    .nullable()
    .transform((signatures) => signatures ?? []),
});

const timestamp = z.iso.datetime({ precision: 0 });
const rootDocument = z.strictObject({
  type: z.literal("hsulab.chain-root/1"),
  userId: z.uuid(),
  credentialId: z.string(),
  publicKey: z.string(),
  issuedAt: timestamp.optional(),
});
const linkDocument = z.strictObject({
  type: z.literal(DEVICE_LINK_TYPE),
  kind: z.enum(["", "MACHINE"]).optional(),
  userId: z.uuid(),
  chainSeq: z.number().int(),
  prevHash: z.string(),
  newKey: z.strictObject({
    keyId: z.string(),
    type: z.enum(["ed25519", "webauthn"]),
    publicKey: z.string(),
    label: z.string().optional(),
  }),
  noiseKey: z.string().optional(),
  label: z.string(),
});
type Link = z.infer<typeof linkDocument>;
const approvalDocument = z.strictObject({
  type: z.literal("hsulab.enrollment-approval/1"),
  machineLink: linkDocument,
  // Only the machine binding matters here. No authority is inferred from policy fields.
  genesis: z.object({
    type: z.literal("hsulab.machine-policy/1"),
    machineId: z.uuid(),
    version: z.literal(1),
    prevHash: z.literal(""),
    ownerUserId: z.uuid(),
    machineKeyId: z.string(),
    noiseKeyId: z.string(),
    issuedAt: timestamp,
    kind: z.enum(["PERSONAL", "LAB"]),
    signers: z.array(z.unknown()),
    services: z.array(z.unknown()),
    grants: z.array(z.unknown()),
  }),
});
type Approval = z.infer<typeof approvalDocument>;

function decode(value: string): Buffer<ArrayBuffer> {
  const bytes = Buffer.from(value, "base64url");
  if (!bytes.length || bytes.toString("base64url") !== value)
    throw new ChainError("document_invalid");
  return bytes;
}

const rpHash = createHash("sha256").update(CONNECT_RP_ID).digest();

function verifyEd25519(publicKey: Uint8Array, payload: Buffer, signature: string): boolean {
  const key = createPublicKey({
    format: "jwk",
    key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(publicKey).toString("base64url") },
  });
  return verify(null, payload, key, decode(signature));
}

/** A stored assertion: its counter may be zero or older than the current sign-in's. */
async function verifyWebauthn(
  publicKey: Uint8Array,
  payload: Buffer,
  signature: z.infer<typeof webauthnSignature>,
): Promise<boolean> {
  const auth = decode(signature.authenticatorData);
  const client = decode(signature.clientDataJSON);
  const { flags, rpIdHash } = parseAuthenticatorData(auth);
  const data = parseStrict(client.toString("utf8"));
  if (!flags.up || !flags.uv || !rpHash.equals(rpIdHash)) return false;
  if (!isObject(data) || data.type !== "webauthn.get") return false;
  if (data.origin !== CONNECT_RP_ORIGIN) return false;
  if (data.crossOrigin !== undefined && data.crossOrigin !== false) return false;
  if (data.challenge !== deviceLinkChallenge(payload)) return false;
  return verifySignature({
    credentialPublicKey: new Uint8Array(publicKey),
    data: Buffer.concat([auth, createHash("sha256").update(client).digest()]),
    signature: decode(signature.signature),
  });
}

/** Requires at least one signature, and every one valid and by another of `keys` (Go VerifyEnvelope). */
export async function verifySignatures(
  payload: Buffer,
  signatures: readonly EntrySignature[],
  keys: ReadonlyMap<string, SigningKey>,
): Promise<void> {
  if (signatures.length === 0) throw new ChainError("no_signature");
  if (new Set(signatures.map((signature) => signature.keyId)).size !== signatures.length)
    throw new ChainError("duplicate_signature");
  for (const signature of signatures) {
    const key = keys.get(signature.keyId);
    if (!key || key.type !== signature.type) throw new ChainError("signer_not_in_previous_set");
    const valid =
      signature.type === "webauthn"
        ? await verifyWebauthn(key.bytes, payload, signature)
        : verifyEd25519(key.bytes, payload, signature.signature);
    if (!valid) throw new ChainError("signature_invalid");
  }
}

/** The first entry: a Passkey that signed its own document, or an unsigned (implicit) one. */
async function acceptRoot(
  chain: DeviceChain,
  payload: Buffer,
  doc: JsonObject,
  signatures: EntrySignature[],
): Promise<DeviceChain> {
  const root = rootDocument.parse(doc);
  const bytes = decode(root.publicKey);
  if (chain.length !== 0) throw new ChainError("device_chain_seq_mismatch");
  if (root.userId !== chain.userId) throw new ChainError("document_invalid");
  if (decode(root.credentialId).length > 1023) throw new ChainError("document_invalid");
  if (!passkeyCanSign(bytes)) throw new ChainError("key_invalid");
  const rootKeyId = passkeyKeyId(bytes);
  const signers = new Map([[rootKeyId, { type: "webauthn" as const, bytes, position: 0 }]]);
  const implicit = root.issuedAt === undefined;
  if (implicit && signatures.length !== 0) throw new ChainError("document_invalid");
  if (!implicit) await verifySignatures(payload, signatures, signers);
  return {
    ...chain,
    length: 1,
    head: implicit ? "" : deviceLinkChallenge(payload),
    rootKeyId,
    rootPending: implicit,
    signers,
  };
}

/** Everything about the next link except who signed it. Returns the key it adds. */
function checkLink(chain: DeviceChain, link: Link): SigningKey {
  if (link.userId !== chain.userId) throw new ChainError("document_invalid");
  if (link.chainSeq !== chain.length) throw new ChainError("device_chain_seq_mismatch");
  if (link.prevHash !== chain.head) throw new ChainError("device_prev_hash_mismatch");
  const { keyId, type, publicKey } = link.newKey;
  const bytes = decode(publicKey);
  if (passkeyKeyId(bytes) !== keyId) throw new ChainError("key_id_mismatch");
  if (chain.signers.has(keyId) || chain.machines.has(keyId))
    throw new ChainError("device_key_duplicate");
  if (link.kind === "MACHINE" && (type !== "ed25519" || chain.length === 0 || chain.rootPending))
    throw new ChainError("machine_link_invalid");
  if (type === "webauthn") {
    if (link.noiseKey !== undefined) throw new ChainError("document_invalid");
    if (!passkeyCanSign(bytes)) throw new ChainError("key_invalid");
    return { type, bytes };
  }
  if (bytes.length !== 32) throw new ChainError("key_invalid");
  if (!link.noiseKey || decode(link.noiseKey).length !== 32)
    throw new ChainError("document_invalid");
  return { type, bytes };
}

/** Portal vouches for its members' Passkeys and for nothing else, and never starts a chain (12.35). */
function verifyPortalLink(
  chain: DeviceChain,
  payload: Buffer,
  signature: EntrySignature,
  newKey: SigningKey,
  memberKeys: TrustedMemberKeys,
): void {
  if (newKey.type !== "webauthn" || chain.length === 0 || chain.rootPending)
    throw new ChainError("portal_link_invalid");
  const memberKey = memberKeys.get(signature.keyId);
  if (!memberKey) throw new ChainError("signer_not_in_previous_set");
  if (!verifyEd25519(memberKey, payload, signature.signature))
    throw new ChainError("signature_invalid");
}

/** Who may sign the next link: Portal for a member's Passkey, a key of the chain for everything else. */
async function verifyLinkSigner(
  chain: DeviceChain,
  payload: Buffer,
  signatures: EntrySignature[],
  newKey: SigningKey,
  memberKeys: TrustedMemberKeys,
): Promise<void> {
  const [only] = signatures;
  if (only?.type === "portal" && signatures.length === 1)
    return verifyPortalLink(chain, payload, only, newKey, memberKeys);
  // A signed or implicit Passkey root comes first; no link starts a chain.
  if (chain.length === 0) throw new ChainError("device_key_kind_unsupported");
  await verifySignatures(payload, signatures, chain.signers);
}

/** The genesis of an approved machine is for this member and for the keys of its link. */
function checkGenesis(chain: DeviceChain, { genesis, machineLink }: Approval): void {
  if (genesis.ownerUserId !== chain.userId) throw new ChainError("owner_mismatch");
  if (genesis.machineKeyId !== machineLink.newKey.keyId)
    throw new ChainError("machine_key_mismatch");
  if (genesis.noiseKeyId !== passkeyKeyId(decode(machineLink.noiseKey ?? "")))
    throw new ChainError("machine_key_mismatch");
}

/** A machine's approval: signed as a whole, but only its inner link extends the chain. */
async function acceptApproval(
  chain: DeviceChain,
  payload: Buffer,
  doc: JsonObject,
  signatures: EntrySignature[],
): Promise<DeviceChain> {
  const approval = approvalDocument.parse(doc);
  if (signatures.length !== 1 || approval.machineLink.kind !== "MACHINE")
    throw new ChainError("enrollment_approval_invalid");
  await verifySignatures(payload, signatures, chain.signers);
  // That signature also proves an implicit root.
  const proven = { ...chain, rootPending: false };
  checkLink(proven, approval.machineLink);
  checkGenesis(proven, approval);
  const inner = Buffer.from(canonicalBytes(doc.machineLink!));
  return extend(proven, inner, approval.machineLink.newKey.keyId, null);
}

/** The chain after `link`, which added a signer, or a machine when `signer` is null. */
function extend(
  chain: DeviceChain,
  link: Buffer,
  keyId: string,
  signer: SigningKey | null,
): DeviceChain {
  return {
    ...chain,
    length: chain.length + 1,
    head: deviceLinkChallenge(link),
    rootPending: false,
    signers: signer
      ? new Map([...chain.signers, [keyId, { ...signer, position: chain.length }]])
      : chain.signers,
    machines: signer ? chain.machines : new Set([...chain.machines, keyId]),
  };
}

/**
 * Verifies the next entry and returns the chain with it, and the key IDs that signed it. Throws when
 * the entry does not extend the chain.
 */
export async function acceptEntry(
  chain: DeviceChain,
  entry: unknown,
  memberKeys: TrustedMemberKeys,
): Promise<{ chain: DeviceChain; signedBy: string[] }> {
  const { payload: encoded, signatures } = envelope.parse(entry);
  const signedBy = signatures.map((signature) => signature.keyId);
  const payload = decode(encoded);
  const doc = parseStrict(payload.toString("utf8"));
  if (!isObject(doc) || !payload.equals(canonicalBytes(doc)))
    throw new ChainError("document_invalid");
  if (doc.type === "hsulab.chain-root/1")
    return { chain: await acceptRoot(chain, payload, doc, signatures), signedBy };
  if (doc.type === "hsulab.enrollment-approval/1")
    return { chain: await acceptApproval(chain, payload, doc, signatures), signedBy };
  const link = linkDocument.parse(doc);
  const newKey = checkLink(chain, link);
  await verifyLinkSigner(chain, payload, signatures, newKey, memberKeys);
  const signer = link.kind === "MACHINE" ? null : newKey;
  return { chain: extend(chain, payload, link.newKey.keyId, signer), signedBy };
}
