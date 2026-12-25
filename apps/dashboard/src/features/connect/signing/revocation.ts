import { useEffect, useState } from "react";
import { errorMessage } from "@/lib/errors";
import {
  getRevocationTemplates,
  listDeviceKeys,
  revokeDeviceKey,
  type RevokeOptions,
} from "../api/client";
import { isConnectError } from "../api/request";
import type { SignedConnection } from "../api/types";
import { sessionSignature, usableSession, withDelegation } from "../session/signer";
import type { SessionRecord } from "../session/store";
import { chainPasskeys, requestSignature, type ChainPasskey, type Envelope } from "./ceremony";
import { signingInput, SigningError, type SigningInput } from "./document";
import { revocationDocument, revocationMessage } from "./revocation-documents";

/**
 * Revoking a key signs one `hsulab.key-revocation/1` document per key it removes (protocol v0.9.1).
 * Preparation (the templates, the documents with their issuedAt, the Passkey chain) happens before the
 * click, so a Passkey prompt opens inside the click (WebKit). A document signed with this browser's
 * session key needs no prompt, so any number of documents can go that way. A Passkey signs one
 * document per prompt: with several documents and no session key, the person signs in again first.
 */

/** A Passkey signature is only valid for a document issued within the last two minutes. */
export const REVOCATION_PREPARED_MAX_AGE_MS = 90_000;

/** Why the last signing Passkey cannot stop yet, and the way on. */
export const ANOTHER_PASSKEY_FIRST =
  "停止簽署要由另一把 Passkey 確認。請先新增一把，或開啟另一把的簽署。";

export type RevocationPrep = {
  keyId: string;
  options: RevokeOptions;
  inputs: SigningInput[];
  chain: ChainPasskey[];
  chains: unknown[];
  /** The machines whose connections stop until their rules are signed again. */
  connections: SignedConnection[];
  /** This browser's session key, when it may sign these documents (none of them is its own passkey). */
  session: SessionRecord | null;
  at: number;
};

export async function prepareRevocation(
  keyId: string,
  options: RevokeOptions,
): Promise<RevocationPrep> {
  const [{ templates, chains, connections }, keys] = await Promise.all([
    getRevocationTemplates(keyId, options.alsoRemoveApproved),
    listDeviceKeys(),
  ]);
  if (templates.length === 0) throw new SigningError("no_documents", "沒有需要簽署的金鑰。");
  const now = new Date();
  const inputs = await Promise.all(
    templates.map((template) => signingInput(revocationDocument(template, now))),
  );
  // A key cannot revoke itself, so the browser offers only the Passkeys that stay.
  const chain = (await chainPasskeys(keys)).filter(
    (passkey) => !templates.some((template) => template.keyId === passkey.keyId),
  );
  const record = await usableSession().catch(() => null);
  // A document that revokes the passkey that delegates this browser's session is signed by a passkey.
  const delegates = record !== null && templates.some((t) => t.keyId === record.passkeyKeyId);
  const session = record && !delegates && (await withDelegation(chains, record)) ? record : null;
  return { keyId, options, inputs, chain, chains, connections, session, at: Date.now() };
}

/**
 * The signed documents for the revocation, in the order of the templates. Called from the click:
 * with a Passkey the prompt opens synchronously, before any await.
 */
export function signRevocationDocuments(prep: RevocationPrep): Promise<Envelope[]> {
  if (Date.now() - prep.at > REVOCATION_PREPARED_MAX_AGE_MS)
    return Promise.reject(new SigningError("stale", "簽署內容已過期，請再試一次。"));
  if (prep.session) {
    const record = prep.session;
    return Promise.all(
      prep.inputs.map(async (input) => {
        const signed = await sessionSignature(record, input.payload, prep.chains);
        if (!signed) throw new SigningError("not_in_chain", "這個瀏覽器還不能簽署這項變更。");
        return {
          payload: input.payload,
          signatures: [signed.signature],
          chains: signed.chains as unknown[],
        };
      }),
    );
  }
  if (prep.inputs.length !== 1)
    return Promise.reject(
      new SigningError(
        "multiple_documents",
        "撤銷這些裝置需要此瀏覽器的簽署授權，請重新登入後再試。",
      ),
    );
  // Nothing left to sign with. An empty list would let the browser offer any Passkey.
  if (prep.chain.length === 0)
    return Promise.reject(new SigningError("no_other_passkey", ANOTHER_PASSKEY_FIRST));
  const input = prep.inputs[0]!;
  return requestSignature(input.challengeBytes, prep.chain).then((signature) => [
    {
      payload: input.payload,
      signatures: [signature],
      ...(prep.chains.length ? { chains: prep.chains } : {}),
    },
  ]);
}

/** Posts the revocation with its signed documents. Connect's refusals become one line each. */
export function commitRevocation(prep: RevocationPrep, documents: Envelope[]) {
  return commitRevocationFor(prep.keyId, prep.options, documents);
}

/** The same post, for a key whose documents were signed elsewhere in the page (the catch-up flow). */
export async function commitRevocationFor(
  keyId: string,
  options: RevokeOptions,
  documents: Envelope[],
) {
  try {
    // Connect pushes the accepted revocations to Portal itself; the browser does not post them again.
    return await revokeDeviceKey(keyId, options, documents);
  } catch (failure) {
    if (isConnectError(failure) && revocationMessage(failure.code)) {
      throw new SigningError(failure.code ?? "revocation", revocationMessage(failure.code)!);
    }
    throw failure;
  }
}

/** Whether a failure says the prepared documents are too old and must be prepared again. */
export function isStaleRevocation(failure: unknown): boolean {
  return (
    (failure instanceof SigningError && failure.code === "stale") ||
    (isConnectError(failure) && failure.code === "issued_at_not_recent")
  );
}

/**
 * The prepared revocation for a key and its options, kept fresh while the sheet is open. Changing
 * the key or an option prepares it again; `refresh` does so after the documents have gone stale.
 */
export function useRevocationPrep(keyId: string | null, options: RevokeOptions) {
  const [prep, setPrep] = useState<RevocationPrep | null>(null);
  const [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);
  const optionKey = JSON.stringify(options);
  useEffect(() => {
    if (!keyId) return;
    let live = true;
    // The sheet's previous documents no longer describe this choice.
    // oxlint-disable-next-line react/set-state-in-effect -- a new key or choice starts a new preparation
    setPrep(null);
    setError("");
    prepareRevocation(keyId, JSON.parse(optionKey) as RevokeOptions).then(
      (ready) => live && setPrep(ready),
      (failure: unknown) => live && setError(errorMessage(failure, "暫時無法準備撤銷內容。")),
    );
    return () => {
      live = false;
    };
  }, [keyId, optionKey, generation]);
  return { prep, error, refresh: () => setGeneration((value) => value + 1) };
}
