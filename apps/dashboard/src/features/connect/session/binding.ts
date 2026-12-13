import { getPasskeys } from "@/api/client";
import { connectRequest } from "../api/request";
import { keyIdOf } from "../signing/bytes";
import { browserLabel, delegationChallenge, delegationDocument, newSessionKey } from "./key";
import {
  deleteSession,
  readSession,
  sessionKeysSupported,
  writeSession,
  type SessionRecord,
} from "./store";

/*
 * Login-bound browser signing (PROTOCOL.md 12.3.2): the sign-in Passkey's assertion signs a
 * hsulab.session-key/1 document naming this browser's key. Binding happens while the sign-in
 * challenge is fetched ahead (useChallengeCache), so the click still calls
 * navigator.credentials.get() at once. Anything that fails here falls back to a plain sign-in.
 */

export type IssuedOptions = { challengeId: string; options: unknown; notAfter?: Date };
export type BoundOptions = IssuedOptions & { sessionKey?: string };

const MIN_BINDING_MS = 60_000;

type RequestOptionsJSON = { challenge: string; [key: string]: unknown };

/**
 * Replaces the server's challenge with SHA-256 of a delegation whose nonce is that challenge.
 * Re-check (`rebind`) reuses this browser's key, so its devices list keeps one entry.
 */
export async function bindOptions(issued: IssuedOptions, rebind = false): Promise<BoundOptions> {
  if (!sessionKeysSupported()) return issued;
  try {
    const options = issued.options as RequestOptionsJSON;
    if (typeof options?.challenge !== "string") return issued;
    // Less than a minute of session left: nothing worth binding, re-check without it.
    if (issued.notAfter && issued.notAfter.getTime() - Date.now() < MIN_BINDING_MS) return issued;
    const current = rebind ? await readSession() : undefined;
    const record = current ?? (await newSessionKey(browserLabel()));
    const document = delegationDocument(record, options.challenge, new Date(), issued.notAfter);
    const { payload, challenge } = await delegationChallenge(document);
    await writeSession(
      {
        ...record,
        payload,
        issuedAt: String(document.issuedAt),
        expiresAt: String(document.expiresAt),
        pending: true,
        assertion: undefined,
        // A re-bind is registered again: Connect replaces the delegation, with its new issuedAt.
        registeredId: undefined,
      },
      "pending",
    );
    return { ...issued, options: { ...options, challenge }, sessionKey: payload };
  } catch {
    return issued;
  }
}

/** After a re-check whose re-bind Portal skipped: drop the pending key it would have used. */
export const forgetBinding = () => deleteSession("pending");

/** After a verified sign-in or re-check: the pending key becomes this browser's, with its assertion. */
export async function rememberBinding(
  bound: BoundOptions,
  credential: PublicKeyCredentialJSON,
  retirePrevious = true,
) {
  if (!bound.sessionKey) return;
  const pending = await readSession("pending");
  if (!pending || pending.payload !== bound.sessionKey) return;
  // A new sign-in made a new key: this browser's previous one is retired once the new one is in.
  const previous = await readSession();
  const retire =
    retirePrevious && previous?.registeredId && previous.keyId !== pending.keyId
      ? previous.registeredId
      : null;
  const response = credential.response as {
    authenticatorData: string;
    clientDataJSON: string;
    signature: string;
  };
  await writeSession({
    ...pending,
    pending: false,
    assertion: {
      credentialId: credential.id,
      authenticatorData: response.authenticatorData,
      clientDataJSON: response.clientDataJSON,
      signature: response.signature,
    },
  });
  await deleteSession("pending");
  void registerSessionKey()
    .catch(() => undefined)
    .then((record) => {
      if (retire && record?.registeredId)
        void connectRequest(`/session-keys/${encodeURIComponent(retire)}/revoke`, {
          method: "POST",
          body: {},
        }).catch(() => undefined);
    });
}

let registering: Promise<SessionRecord | undefined> | null = null;

/**
 * Hands this browser's delegation to Connect (POST /session-keys) once. The delegating Passkey's
 * key ID comes from the account's own Passkey list: an assertion does not carry its public key.
 */
export function registerSessionKey(): Promise<SessionRecord | undefined> {
  registering ??= register().finally(() => (registering = null));
  return registering;
}

async function register(): Promise<SessionRecord | undefined> {
  const record = await readSession();
  if (!record?.assertion || !record.payload) return record;
  if (record.registeredId) return record;
  if (record.expiresAt && Date.parse(record.expiresAt) <= Date.now()) {
    await deleteSession();
    return undefined;
  }
  const passkey = (await getPasskeys()).find(
    (item) => item.credentialId === record.assertion!.credentialId,
  );
  if (!passkey) return record;
  const passkeyKeyId = await keyIdOf(passkey.publicKey);
  const created = (await connectRequest("/session-keys", {
    method: "POST",
    body: {
      delegation: {
        payload: record.payload,
        signatures: [{ type: "webauthn", keyId: passkeyKeyId, ...withoutId(record.assertion) }],
      },
      // On an empty chain this Passkey becomes the root; Connect keeps only key IDs, so it is named.
      passkeyRoot: { credentialId: passkey.credentialId, publicKey: passkey.publicKey },
    },
  })) as { id?: unknown };
  const next = { ...record, passkeyKeyId, registeredId: String(created.id ?? "") };
  await writeSession(next);
  return next;
}

const withoutId = ({ credentialId: _id, ...rest }: NonNullable<SessionRecord["assertion"]>) => rest;

/** The envelope Connect and machines verify: the delegation, signed by the sign-in Passkey. */
export function delegationEnvelope(record: SessionRecord) {
  if (!record.payload || !record.assertion || !record.passkeyKeyId) return null;
  return {
    payload: record.payload,
    signatures: [{ type: "webauthn", keyId: record.passkeyKeyId, ...withoutId(record.assertion) }],
  };
}

/** Sign-out: the key goes with the session. */
export const forgetSessionKey = () => Promise.all([deleteSession(), deleteSession("pending")]);
