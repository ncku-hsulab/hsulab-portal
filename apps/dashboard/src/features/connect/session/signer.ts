import { connectRequest } from "../api/request";
import { fromBase64Url, keyIdOf } from "../signing/bytes";
import { isObject, parseStrict } from "@/lib/connect-jcs";
import { delegationEnvelope, registerSessionKey } from "./binding";
import { signWithSessionKey, withinHighRiskWindow } from "./key";
import { readSession, type SessionRecord } from "./store";

/*
 * Signing with this browser's session key (PROTOCOL.md 12.3): no prompt. Allowed for a document
 * the key may sign (never a chain link or an enrollment bundle), for a high-risk one only within
 * 10 minutes of the sign-in, and only when the delegating Passkey's chain is in the proof.
 */

export type SessionUse = { highRisk: boolean };

/** This browser's key when Connect has its delegation and it has not expired. */
export async function usableSession(): Promise<SessionRecord | null> {
  const record = (await readSession()) ?? null;
  if (!record) return null;
  const registered = record.registeredId
    ? record
    : ((await registerSessionKey().catch(() => undefined)) ?? null);
  if (!registered?.registeredId || !registered.passkeyKeyId || !registered.expiresAt) return null;
  return Date.parse(registered.expiresAt) > Date.now() ? registered : null;
}

/** Whether `record` may sign a document of this kind right now. */
export const sessionMaySign = (record: SessionRecord | null, use: SessionUse | undefined) =>
  Boolean(record && use && (!use.highRisk || withinHighRiskWindow(record.issuedAt)));

type Proof = { links: { payload: string; signatures?: unknown[] }[]; delegation?: unknown };

/**
 * The proofs with this browser's delegation added to the one that proves its Passkey: a link that
 * adds that Passkey, or an implicit root that is that Passkey. Null when no proof does.
 */
export async function withDelegation(chains: unknown[] | undefined, record: SessionRecord) {
  const delegation = delegationEnvelope(record);
  if (!delegation || !chains?.length) return null;
  const proofs = chains as Proof[];
  for (let index = 0; index < proofs.length; index++) {
    for (const link of proofs[index]!.links) {
      const doc = parseStrict(new TextDecoder().decode(fromBase64Url(link.payload)));
      if (!isObject(doc)) continue;
      const newKey = isObject(doc.newKey) ? doc.newKey : null;
      const keyId =
        newKey && typeof newKey.keyId === "string"
          ? newKey.keyId
          : typeof doc.publicKey === "string" && doc.type === "hsulab.chain-root/1"
            ? await keyIdOf(doc.publicKey)
            : null;
      if (keyId === record.passkeyKeyId)
        return proofs.map((proof, at) => (at === index ? { ...proof, delegation } : proof));
    }
  }
  return null;
}

/** Signs `payload` with the session key; the envelope's chains carry its delegation. */
export async function sessionSignature(record: SessionRecord, payload: string, chains?: unknown[]) {
  const proofs = await withDelegation(chains, record);
  if (!proofs) return null;
  return { signature: await signWithSessionKey(record, payload), chains: proofs };
}

// ---- approval on another device (PROTOCOL.md 12.3.6) ----

export type SigningRequest = {
  id: string;
  payload: string;
  documentKind: string;
  machineName?: string;
  deviceLabel: string;
  createdAt: string;
  expiresAt: string;
  status: "PENDING" | "SIGNED" | "DENIED" | "EXPIRED";
  signature?: { type: string; keyId: string; [key: string]: unknown };
  chains?: unknown[];
};

export async function createSigningRequest(body: {
  payload: string;
  documentKind: string;
  machineId?: string;
}) {
  return (await connectRequest("/signing-requests", { method: "POST", body })) as {
    id: string;
    expiresAt: string;
  };
}

export const getSigningRequest = async (id: string, signal?: AbortSignal) =>
  (await connectRequest(`/signing-requests/${encodeURIComponent(id)}`, {
    signal,
  })) as SigningRequest;

export const signSigningRequest = (id: string, signature: unknown, chains: unknown[]) =>
  connectRequest(`/signing-requests/${encodeURIComponent(id)}/signature`, {
    method: "POST",
    body: { signature, chains },
  });

export const denySigningRequest = (id: string) =>
  connectRequest(`/signing-requests/${encodeURIComponent(id)}/deny`, { method: "POST", body: {} });
