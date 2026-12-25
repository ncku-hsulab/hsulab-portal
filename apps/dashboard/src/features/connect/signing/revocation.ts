import { useEffect, useState } from "react";
import { errorMessage } from "@/lib/errors";
import {
  getDeviceChain,
  getRevocationTemplates,
  revokeDeviceKey,
  type RevokeOptions,
} from "../api/client";
import { isConnectError } from "../api/request";
import type { DeviceChain, SignedConnection } from "../api/types";
import { sessionSignature, usableSession, withDelegation } from "../session/signer";
import type { SessionRecord } from "../session/store";
import { keyIdOf } from "./bytes";
import { chainPasskeys, requestSignature, type ChainPasskey, type Envelope } from "./ceremony";
import { signingInput, SigningError, type SigningInput } from "./document";
import {
  revocationDocument,
  revocationMessage,
  type RevocationTemplate,
} from "./revocation-documents";

/**
 * Revoking a key signs one `hsulab.key-revocation/1` document per key it removes (protocol v0.9.1).
 * Preparation (the templates, the documents with their issuedAt, the Passkey chain) happens before the
 * click, so a Passkey prompt opens inside the click (WebKit). A Passkey signs one document per prompt, and
 * a press opens one prompt: `signRevocation` keeps what is confirmed until every document is signed.
 */

/** Connect takes a revocation document for two minutes after its issuedAt, whoever signs it. */
export const REVOCATION_PREPARED_MAX_AGE_MS = 90_000;

/** Why the last signing Passkey cannot stop yet, and the way on. */
export const ANOTHER_PASSKEY_FIRST =
  "停止簽署要由另一把 Passkey 確認。請先新增一把，或開啟另一把的簽署。";

export type RevocationPrep = {
  keyId: string;
  options: RevokeOptions;
  /** The documents that a Passkey signs, one prompt each. */
  byPasskey: SigningInput[];
  /** The documents that this browser's session key signs, without a prompt. */
  bySession: SigningInput[];
  /** The Passkeys that may confirm: they sign now, and this revocation does not end them. */
  chain: ChainPasskey[];
  chains: unknown[];
  /** The machines whose connections stop until their rules are signed again. */
  connections: SignedConnection[];
  session: SessionRecord | null;
  at: number;
};

/**
 * The keys whose revocation only a Passkey may sign: the chain root and every Passkey (protocol
 * `targetNeedsPasskey`). The others may be revoked with this browser's session key.
 */
async function passkeyOnlyTargets({ chainRootKeyId, keys }: DeviceChain): Promise<Set<string>> {
  const passkeys = keys.filter((key) => key.kind === "PASSKEY");
  return new Set([
    chainRootKeyId,
    ...(await Promise.all(passkeys.map((key) => keyIdOf(key.publicKey)))),
  ]);
}

export async function prepareRevocation(
  keyId: string,
  options: RevokeOptions,
): Promise<RevocationPrep> {
  const [{ templates, chains, connections }, owner] = await Promise.all([
    getRevocationTemplates(keyId, options.alsoRemoveApproved),
    getDeviceChain(),
  ]);
  if (templates.length === 0) throw new SigningError("no_documents", "沒有需要簽署的金鑰。");
  const now = new Date();
  // A key cannot revoke itself, so only the Passkeys that stay may confirm.
  const chain = (await chainPasskeys(owner.keys)).filter(
    (passkey) => !templates.some((template) => template.keyId === passkey.keyId),
  );
  // The session key signs in the name of the Passkey that delegated it, so that one has to stay too.
  const record = await usableSession().catch(() => null);
  const session =
    record &&
    chain.some((passkey) => passkey.keyId === record.passkeyKeyId) &&
    (await withDelegation(chains, record))
      ? record
      : null;
  const passkeyOnly = await passkeyOnlyTargets(owner);
  const needsPasskey = ({ keyId: target }: RevocationTemplate) =>
    session === null || passkeyOnly.has(target);
  const inputs = (chosen: RevocationTemplate[]) =>
    Promise.all(chosen.map((template) => signingInput(revocationDocument(template, now))));
  return {
    keyId,
    options,
    byPasskey: await inputs(templates.filter(needsPasskey)),
    bySession: await inputs(templates.filter((template) => !needsPasskey(template))),
    chain,
    chains,
    connections,
    session,
    at: now.getTime(),
  };
}

/**
 * One press: a Passkey signs the next document it has to, and the prompt opens before any await.
 * `confirmed` are the Passkey-signed documents of the presses before; a cancelled prompt adds none.
 * `documents` is null until every document is signed, and nothing is sent before that.
 */
export async function signRevocation(
  prep: RevocationPrep,
  confirmed: Envelope[],
): Promise<{ confirmed: Envelope[]; documents: Envelope[] | null }> {
  if (Date.now() - prep.at > REVOCATION_PREPARED_MAX_AGE_MS)
    throw new SigningError("stale", "簽署內容已過期，請再試一次。");
  const next = prep.byPasskey[confirmed.length];
  if (next) {
    // Nothing left to sign with. An empty list would let the browser offer any Passkey.
    if (prep.chain.length === 0) throw new SigningError("no_other_passkey", ANOTHER_PASSKEY_FIRST);
    const signature = await requestSignature(next.challengeBytes, prep.chain);
    confirmed = [
      ...confirmed,
      {
        payload: next.payload,
        signatures: [signature],
        ...(prep.chains.length ? { chains: prep.chains } : {}),
      },
    ];
  }
  if (confirmed.length < prep.byPasskey.length) return { confirmed, documents: null };
  const own = await Promise.all(prep.bySession.map((input) => signWithBrowser(prep, input)));
  return { confirmed, documents: [...confirmed, ...own] };
}

async function signWithBrowser(prep: RevocationPrep, { payload }: SigningInput): Promise<Envelope> {
  const signed = prep.session && (await sessionSignature(prep.session, payload, prep.chains));
  if (!signed) throw new SigningError("not_in_chain", "這個瀏覽器還不能簽署這項變更。");
  return { payload, signatures: [signed.signature], chains: signed.chains };
}

/** How many Passkey confirmations are done and left, when it takes more than one. */
export function confirmationWords(done: number, total: number): string | undefined {
  if (total < 2) return undefined;
  if (done === 0) return `需要用 Passkey 確認 ${total} 次，全部完成才會生效。`;
  if (done < total) return `已確認 ${done} 次，還要 ${total - done} 次才會生效。請繼續確認。`;
  return `已確認 ${total} 次，請再按一次送出。`;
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
 * The prepared revocation for a key and its options, and the confirmations so far. Changing the key or
 * an option prepares it again and starts over; `refresh` does so after the documents have gone stale.
 */
export function useRevocationPrep(keyId: string | null, options: RevokeOptions) {
  const [state, setState] = useState<{ prep: RevocationPrep; confirmed: Envelope[] } | null>(null);
  const [error, setError] = useState("");
  const [generation, setGeneration] = useState(0);
  const optionKey = JSON.stringify(options);
  useEffect(() => {
    if (!keyId) return;
    let live = true;
    // The sheet's previous documents no longer describe this choice.
    // oxlint-disable-next-line react/set-state-in-effect -- a new key or choice starts a new preparation
    setState(null);
    setError("");
    prepareRevocation(keyId, JSON.parse(optionKey) as RevokeOptions).then(
      (prep) => live && setState({ prep, confirmed: [] }),
      (failure: unknown) => live && setError(errorMessage(failure, "暫時無法準備撤銷內容。")),
    );
    return () => {
      live = false;
    };
  }, [keyId, optionKey, generation]);

  /** Call straight from the click. Null while more confirmations are needed. */
  async function sign({ prep, confirmed }: NonNullable<typeof state>) {
    const result = await signRevocation(prep, confirmed);
    setState((now) => (now?.prep === prep ? { prep, confirmed: result.confirmed } : now));
    return result.documents;
  }
  return {
    prep: state?.prep ?? null,
    confirmed: state?.confirmed.length ?? 0,
    error,
    sign: () => (state ? sign(state) : Promise.resolve(null)),
    refresh: () => setGeneration((value) => value + 1),
  };
}
