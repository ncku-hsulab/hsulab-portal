import { parseAuthenticatorData, verifySignature } from "@simplewebauthn/server/helpers";
import { createHash, createPublicKey, verify } from "node:crypto";
import { z } from "zod";
import { canonicalBytes, isObject, parseStrict } from "../../../../../packages/connect-jcs.ts";
import {
  CONNECT_RP_ID,
  CONNECT_RP_ORIGIN,
  DEVICE_LINK_TYPE,
  deviceLinkChallenge,
  passkeyCanSign,
  passkeyKeyId,
} from "./device-link.ts";

const signature = z.strictObject({
  type: z.literal("ed25519"),
  keyId: z.string(),
  signature: z.string(),
});
export const meshSignature = z.discriminatedUnion("type", [
  signature,
  signature.extend({
    type: z.literal("webauthn"),
    authenticatorData: z.string(),
    clientDataJSON: z.string(),
  }),
]);
const envelope = z.strictObject({
  payload: z.string(),
  signatures: z
    .array(meshSignature)
    .nullable()
    .transform((signatures) => signatures ?? []),
});
const timestamp = z.iso.datetime({ precision: 0 });
const root = z.strictObject({
  type: z.literal("hsulab.chain-root/1"),
  userId: z.uuid(),
  credentialId: z.string(),
  publicKey: z.string(),
  issuedAt: timestamp.optional(),
});
const link = z.strictObject({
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
const approval = z.strictObject({
  type: z.literal("hsulab.enrollment-approval/1"),
  machineLink: link,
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

type SigningKey = { type: "webauthn" | "ed25519"; bytes: Uint8Array };
type Input = { userId: string; rootKeyId: string; keyId: string; links: unknown[] };
/**
 * Where a revoked key stopped signing: the chain length then, and the head at that length. Links it
 * signed below that length count, when the chain replays through that head (replayState in the
 * protocol's pkg/policy/chain.go).
 */
export type RevokedKeys = ReadonlyMap<string, { chainSeq: number; headHash: string }>;

function decode(value: string) {
  const bytes = Buffer.from(value, "base64url");
  if (!bytes.length || bytes.toString("base64url") !== value) throw new Error("Invalid base64url");
  return bytes;
}

const rpHash = createHash("sha256").update(CONNECT_RP_ID).digest();

async function verifySignatures(
  payload: Buffer,
  signatures: z.infer<typeof envelope>["signatures"],
  keys: ReadonlyMap<string, SigningKey>,
) {
  const seen = new Set<string>();
  for (const sig of signatures) {
    const key = keys.get(sig.keyId);
    if (!key || key.type !== sig.type || seen.has(sig.keyId)) return false;
    seen.add(sig.keyId);
    const bytes = decode(sig.signature);
    if (sig.type === "ed25519") {
      const publicKey = createPublicKey({
        format: "jwk",
        key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(key.bytes).toString("base64url") },
      });
      if (!verify(null, payload, publicKey, bytes)) return false;
      continue;
    }

    // Replay a historical assertion. Its counter can be zero or older than the current login.
    const auth = decode(sig.authenticatorData);
    const { flags, rpIdHash } = parseAuthenticatorData(auth);
    const client = decode(sig.clientDataJSON);
    const data = parseStrict(client.toString("utf8"));
    if (
      !flags.up ||
      !flags.uv ||
      !rpHash.equals(rpIdHash) ||
      !isObject(data) ||
      data.type !== "webauthn.get" ||
      data.origin !== CONNECT_RP_ORIGIN ||
      (data.crossOrigin !== undefined && data.crossOrigin !== false) ||
      data.challenge !== deviceLinkChallenge(payload)
    )
      return false;
    if (
      !(await verifySignature({
        credentialPublicKey: new Uint8Array(key.bytes),
        data: Buffer.concat([auth, createHash("sha256").update(client).digest()]),
        signature: bytes,
      }))
    )
      return false;
  }
  return seen.size > 0;
}

/**
 * Require a chain that introduces the requested live CLI or registered Passkey at any position. It
 * may continue past that key, up to the full chain.
 */
export async function verifyMeshChain(
  input: Input,
  rootPublicKey: Uint8Array,
  revoked: RevokedKeys,
  activePasskeyIDs?: ReadonlySet<string>,
): Promise<boolean> {
  return Boolean(await meshSignerPublicKey(input, rootPublicKey, revoked, activePasskeyIDs));
}

export async function meshSignerPublicKey(
  input: Input,
  rootPublicKey: Uint8Array,
  revoked: RevokedKeys,
  activePasskeyIDs?: ReadonlySet<string>,
  assertion?: { payload: Buffer; signature: z.infer<typeof meshSignature> },
): Promise<string | false> {
  try {
    const { userId, rootKeyId, keyId, links } = input;
    if (
      links.length > 1024 ||
      revoked.has(keyId) ||
      passkeyKeyId(rootPublicKey) !== rootKeyId ||
      !passkeyCanSign(rootPublicKey)
    )
      return false;
    const checkSigner = async (key: SigningKey) => {
      if (
        assertion &&
        (assertion.signature.keyId !== keyId ||
          !(await verifySignatures(
            assertion.payload,
            [assertion.signature],
            new Map([[keyId, key]]),
          )))
      )
        return false;
      return Buffer.from(key.bytes).toString("base64url");
    };
    const rootKey: SigningKey = { type: "webauthn", bytes: rootPublicKey };
    let signer = keyId === rootKeyId ? rootKey : undefined;
    if (!links.length) return signer ? checkSigner(signer) : false;
    const keys = new Map([[rootKeyId, rootKey]]);
    const signedRevoked = new Set<string>();
    const canonical = new Set<string>();
    // A revoked key signs no link from its position on.
    const verifyLink = (
      payload: Buffer,
      signatures: z.infer<typeof envelope>["signatures"],
      length: number,
    ) => {
      for (const sig of signatures) {
        const at = revoked.get(sig.keyId);
        if (!at) continue;
        if (length >= at.chainSeq) return false;
        signedRevoked.add(sig.keyId);
      }
      return verifySignatures(payload, signatures, keys);
    };
    const reached = (length: number) => {
      for (const [id, at] of revoked)
        if (at.chainSeq === length && at.headHash === head) canonical.add(id);
    };
    const used = new Set([rootKeyId]);
    let head = "";
    for (const [index, entry] of links.entries()) {
      const { payload, signatures } = envelope.parse(entry);
      const bytes = decode(payload);
      const doc = parseStrict(bytes.toString("utf8"));
      if (!isObject(doc) || !bytes.equals(canonicalBytes(doc))) return false;

      if (index === 0) {
        const anchor = root.parse(doc);
        if (
          anchor.userId !== userId ||
          !decode(anchor.publicKey).equals(rootPublicKey) ||
          decode(anchor.credentialId).length > 1023
        )
          return false;
        // A nil Go signature slice encodes as null. Only an implicit root can
        // have no signatures, and it must be authenticated by link 1.
        if (!anchor.issuedAt) {
          if (signatures.length !== 0) return false;
          continue;
        }
        if (!(await verifyLink(bytes, signatures, index))) return false;
        head = deviceLinkChallenge(bytes);
        reached(index + 1);
        continue;
      }

      const bundle = doc.type === "hsulab.enrollment-approval/1" ? approval.parse(doc) : null;
      const device = bundle?.machineLink ?? link.parse(doc);
      const { newKey, noiseKey, kind } = device;
      const pub = decode(newKey.publicKey);
      if (
        device.userId !== userId ||
        device.chainSeq !== index ||
        device.prevHash !== head ||
        used.has(newKey.keyId) ||
        passkeyKeyId(pub) !== newKey.keyId
      )
        return false;
      if (newKey.type === "ed25519") {
        if (pub.length !== 32 || !noiseKey || decode(noiseKey).length !== 32) return false;
      } else if (kind === "MACHINE" || noiseKey !== undefined || !passkeyCanSign(pub)) return false;
      if (bundle) {
        const { genesis } = bundle;
        if (
          signatures.length !== 1 ||
          kind !== "MACHINE" ||
          genesis.ownerUserId !== userId ||
          genesis.machineKeyId !== newKey.keyId ||
          !noiseKey ||
          genesis.noiseKeyId !== passkeyKeyId(decode(noiseKey))
        )
          return false;
      } else if (!head && kind === "MACHINE") return false;

      if (!(await verifyLink(bytes, signatures, index))) return false;
      const key: SigningKey = { type: newKey.type, bytes: pub };
      const registered = newKey.type === "ed25519" || activePasskeyIDs?.has(newKey.keyId) === true;
      if (newKey.keyId === keyId) {
        if (kind === "MACHINE" || !registered) return false;
        signer = key;
      }
      used.add(newKey.keyId);
      // A revoked Passkey may be gone from Portal. The links it signed before still count.
      if (kind !== "MACHINE" && (registered || revoked.has(newKey.keyId)))
        keys.set(newKey.keyId, key);
      // A bundle signs the whole approval but only its inner link advances the chain.
      head = deviceLinkChallenge(bundle ? Buffer.from(canonicalBytes(doc.machineLink!)) : bytes);
      reached(index + 1);
    }
    // Without its head, a link by a revoked key may be on a fork.
    for (const id of signedRevoked) if (!canonical.has(id)) return false;
    return signer ? checkSigner(signer) : false;
  } catch {
    // Malformed JCS, envelopes, COSE keys or signatures cannot prove a signer.
    return false;
  }
}
