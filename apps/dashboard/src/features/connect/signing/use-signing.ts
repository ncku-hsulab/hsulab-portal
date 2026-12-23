import { waitForSignature } from "./wait-for-signature";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessage } from "@/lib/errors";
import { getPolicyDraft, listDeviceKeys, type Applied } from "../api/client";
import { isConnectError } from "../api/request";
import {
  CeremonyCancelled,
  chainPasskeys,
  requestSignature,
  type ChainPasskey,
  type Envelope,
} from "./ceremony";
import { describeChange, type Names, type Review } from "./describe";
import { grantWords, payloadWords } from "./fingerprint";
import {
  applyChange,
  openPolicyDraft,
  signingInput,
  SigningError,
  type PolicyChange,
  type SigningInput,
} from "./document";
import { isObject, type JsonObject } from "@/lib/connect-jcs";
import { isHighRisk } from "./high-risk";
import { preparedIsStale, sameReview } from "./fresh-prepare";
import {
  createSigningRequest,
  denySigningRequest,
  getSigningRequest,
  sessionMaySign,
  sessionSignature,
  usableSession,
  withDelegation,
  type SessionUse,
} from "../session/signer";
import type { SessionRecord } from "../session/store";
import { sessionFor } from "../session/daemon-gate";

/** Everything the click needs, computed before it (WebKit user activation). */
export type Prepared = {
  input: SigningInput;
  review: Review;
  chain: ChainPasskey[];
  /**
   * The chain proof: the server draft's, kept exactly as sent, or the complete owner chain for
   * documents the dashboard assembles (`ownerChainProof`).
   */
  chains?: unknown[];
  /** The six words shown under the review; by default those of the payload. */
  words?: string[];
  /**
   * The words also appear in the owner's machines' notices: only a new grant raises one
   * (PROTOCOL.md 3.5.4); other changes notify nobody's machine.
   */
  notice?: boolean;
  /**
   * Set when this browser's session key may sign this kind of document (PROTOCOL.md 12.3): never
   * for a chain link or an enrollment bundle. `highRisk` limits it to 10 minutes after sign-in.
   */
  session?: SessionUse;
  /** For an approval on another device: what kind of document, and for which machine. */
  documentKind?: string;
  machineId?: string;
};

/** Who signs when the button is pressed: this browser's key (no prompt) or a Passkey. */
export type Signer = "session" | "passkey";

export type SignState =
  | { phase: "preparing" }
  | {
      phase: "ready";
      prepared: Prepared & { words: string[] };
      /** When the review was prepared (epoch ms): a session-key signature needs a fresh one. */
      at: number;
      /** `not-signer`: the Passkey (or this browser's key) used does not sign; pick another. */
      note?: "cancelled" | "conflict" | "denied" | "expired" | "not-signer";
      fresh?: Set<string>;
      signer?: Signer;
    }
  | { phase: "waiting" | "uploading"; prepared: Prepared & { words: string[] } }
  | {
      phase: "elsewhere";
      prepared: Prepared & { words: string[] };
      requestId: string;
      expiresAt: string;
    }
  | { phase: "done"; prepared: Prepared & { words: string[] }; applied: Applied | void }
  | {
      phase: "error";
      message: string;
      prepared?: Prepared & { words: string[] };
    };

type SignReady = Extract<SignState, { phase: "ready" }>;

/** Prepares a machine-policy change: the server's draft, our one change, the review. */
export function policyPreparer(
  machineId: string,
  change: PolicyChange | ((draft: JsonObject) => PolicyChange),
  names: Names,
) {
  return async (): Promise<Prepared> => {
    const [draft, keys] = await Promise.all([getPolicyDraft(machineId), listDeviceKeys()]);
    const base = await openPolicyDraft(draft);
    const applied = typeof change === "function" ? change(base) : change;
    const next = applyChange(base, applied);
    const [input, chain, words] = await Promise.all([
      signingInput(next),
      chainPasskeys(keys),
      applied.kind === "add-grant" ? addedGrantWords(next, applied.grant.id) : undefined,
    ]);
    return {
      input,
      review: describeChange(base, next, names),
      chain,
      chains: draft.chains,
      words,
      notice: applied.kind === "add-grant",
      session: await sessionFor([machineId], { highRisk: isHighRisk(base, next) }),
      documentKind: "machine-policy",
      machineId,
    };
  };
}

/**
 * A new grant shows the grant's own words (T-A): SHA-256 of the grant object exactly as it is
 * canonicalized in the signed policy, the same words the machines' native notices show.
 */
async function addedGrantWords(document: JsonObject, grantId: string) {
  const grants = Array.isArray(document.grants) ? document.grants : [];
  const grant = grants.find((item) => isObject(item) && item.id === grantId);
  return isObject(grant) ? grantWords(grant) : undefined;
}

/** Every line a person reads on a review, to compare two of them. */
export const reviewLines = (review: Review) => [
  review.sentence.map((phrase) => phrase.text).join(""),
  ...review.rows.map((row) => `${row.label}${row.value}`),
  ...review.also,
];

/**
 * One signature from review to upload: one Passkey signs one document. `prepare` runs when the review opens and again after a
 * 409 (never re-signed silently: the person signs the new version). `submit` uploads the
 * envelope; it is the policy upload, a request approval, an enrollment, and so on.
 */
export function useSigning(
  prepare: (() => Promise<Prepared>) | null,
  submit: (envelope: Envelope) => Promise<Applied | void>,
) {
  const [state, setState] = useState<SignState>({ phase: "preparing" });
  const round = useRef(0);
  const session = useRef<SessionRecord | null>(null);
  const polling = useRef<(() => void) | null>(null);
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });

  const load = useCallback(
    async (note?: "conflict", previous?: Review) => {
      if (!prepare) return;
      const mine = ++round.current;
      try {
        const [base, record] = await Promise.all([prepare(), usableSession().catch(() => null)]);
        const prepared = { ...base, words: base.words ?? (await payloadWords(base.input.payload)) };
        // Decided before the click: a Passkey prompt must start inside it (WebKit).
        const signer: Signer =
          sessionMaySign(record, base.session) && (await withDelegation(base.chains, record!))
            ? "session"
            : "passkey";
        session.current = signer === "session" ? record : null;
        if (mine !== round.current) return;
        const before = previous ? new Set(reviewLines(previous)) : null;
        setState({
          phase: "ready",
          prepared,
          at: Date.now(),
          note,
          signer,
          fresh: before
            ? new Set(reviewLines(prepared.review).filter((line) => !before.has(line)))
            : undefined,
        });
      } catch (failure) {
        if (mine !== round.current) return;
        setState({ phase: "error", message: errorMessage(failure, "暫時無法準備簽署內容。") });
      }
    },
    [prepare],
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the draft is known only after the read
    void load();
    const rounds = round;
    // Anything still on its way is discarded.
    return () => {
      rounds.current++;
      polling.current?.();
    };
  }, [load]);

  const reload = (note?: "conflict", previous?: Review) => {
    setState({ phase: "preparing" });
    void load(note, previous);
  };

  /** Uploads one envelope and settles the state. */
  function finish(prepared: Prepared & { words: string[] }, envelope: Envelope) {
    setState({ phase: "uploading", prepared });
    return submitRef
      .current(envelope)
      .then((applied) => setState({ phase: "done", prepared, applied }));
  }

  /**
   * Call straight from the click: the passkey prompt opens before any await. With this browser's
   * session key there is no prompt at all, so a review that has gone stale is prepared again first
   * (Connect refuses an old issuedAt on a session-key document). Passkey signing is unchanged.
   */
  function sign() {
    if (state.phase !== "ready") return;
    const current = state;
    // oxlint-disable-next-line react/purity -- an event handler reads the clock, not render
    if (current.signer === "session" && prepare && preparedIsStale(current.at, Date.now())) {
      void signFresh(current, prepare);
      return;
    }
    submitSigned(current.prepared, current.signer ?? "passkey", session.current);
  }

  /**
   * Prepares the review again for a session-key signature. The same lines: sign the fresh input.
   * Different lines (or the session no longer applies): the person reviews the new version, as
   * after a conflict.
   */
  async function signFresh(current: SignReady, runPrepare: () => Promise<Prepared>) {
    const mine = ++round.current;
    setState({ phase: "waiting", prepared: current.prepared });
    try {
      const base = await runPrepare();
      const fresh = { ...base, words: base.words ?? (await payloadWords(base.input.payload)) };
      if (mine !== round.current) return;
      const record = session.current;
      const stillSession =
        record !== null &&
        sessionMaySign(record, fresh.session) &&
        (await withDelegation(fresh.chains, record));
      if (
        !sameReview(reviewLines(current.prepared.review), reviewLines(fresh.review)) ||
        !stillSession
      ) {
        reload("conflict", current.prepared.review);
        return;
      }
      submitSigned(fresh, "session", record);
    } catch (failure) {
      if (mine !== round.current) return;
      setState({
        phase: "error",
        prepared: current.prepared,
        message: errorMessage(failure, "暫時無法重新準備簽署內容。"),
      });
    }
  }

  function submitSigned(
    prepared: Prepared & { words: string[] },
    signer: Signer,
    record: SessionRecord | null,
  ) {
    const pending =
      signer === "session" && record
        ? sessionSignature(record, prepared.input.payload, prepared.chains).then((signed) => {
            if (!signed) throw new SigningError("not_in_chain", "這個瀏覽器還不能簽署這項變更。");
            return { signature: signed.signature, chains: signed.chains as unknown[] };
          })
        : requestSignature(prepared.input.challengeBytes, prepared.chain).then((signature) => ({
            signature,
            chains: prepared.chains,
          }));
    setState({ phase: "waiting", prepared });
    void pending
      .then(({ signature, chains }) =>
        finish(prepared, {
          payload: prepared.input.payload,
          signatures: [signature],
          ...(chains?.length ? { chains } : {}),
        }),
      )
      .catch((failure: unknown) => {
        if (failure instanceof CeremonyCancelled)
          return setState({ phase: "ready", prepared, at: Date.now(), note: "cancelled" });
        // A version conflict carries the current head; other 409s (already decided) do not.
        if (
          isConnectError(failure) &&
          failure.httpStatus === 409 &&
          failure.problem.currentVersion !== undefined
        )
          return reload("conflict", prepared.review);
        const notInChain =
          (failure instanceof SigningError && failure.code === "not_in_chain") ||
          (isConnectError(failure) && failure.code === "signer_not_in_previous_set");
        // Not a dead end: the same review again, signed by a Passkey that signs (the browser's
        // sheet lists every one), another device, or after turning this one's signing on.
        if (notInChain)
          return setState({
            phase: "ready",
            prepared,
            at: Date.now(),
            note: "not-signer",
            signer: "passkey",
          });
        setState({
          phase: "error",
          prepared,
          message: errorMessage(failure, "簽署沒有完成，沒有任何變更。"),
        });
      });
  }

  /**
   * Approval on another device (PROTOCOL.md 12.3.6): the payload goes to the person's other
   * signed-in devices and `hsulab approve`; one of them signs it, and this page uploads it.
   */
  function askElsewhere() {
    if (state.phase !== "ready" || !state.prepared.documentKind) return;
    const { prepared } = state;
    setState({ phase: "waiting", prepared });
    // Left (or reloaded) before the request was created: no poll starts behind the page.
    const mine = round.current;
    createSigningRequest({
      payload: prepared.input.payload,
      documentKind: prepared.documentKind!,
      ...(prepared.machineId ? { machineId: prepared.machineId } : {}),
    })
      .then((created) => {
        // …and the request is closed so nobody signs it for a page that is gone.
        if (mine !== round.current) {
          void denySigningRequest(created.id).catch(() => undefined);
          return;
        }
        setState({
          phase: "elsewhere",
          prepared,
          requestId: created.id,
          expiresAt: created.expiresAt,
        });
        polling.current = waitForSignature(
          (signal) => getSigningRequest(created.id, signal),
          created.expiresAt,
          (request) => {
            if (mine !== round.current) return;
            polling.current = null;
            if (request?.status !== "SIGNED" || !request.signature)
              return setState({
                phase: "ready",
                prepared,
                at: Date.now(),
                note: request?.status === "DENIED" ? "denied" : "expired",
              });
            void finish(prepared, {
              payload: prepared.input.payload,
              signatures: [request.signature],
              ...(request.chains?.length ? { chains: request.chains } : {}),
            }).catch((failure: unknown) => {
              if (mine === round.current)
                setState({
                  phase: "error",
                  prepared,
                  message: errorMessage(failure, "無法確認變更是否已套用，請重新整理。"),
                });
            });
          },
        );
      })
      .catch((failure: unknown) => {
        if (mine !== round.current) return;
        setState({
          phase: "error",
          prepared,
          message: errorMessage(failure, "暫時無法通知其他裝置。"),
        });
      });
  }

  /** Stops waiting for another device; the request is closed so nobody signs it later. */
  function stopElsewhere() {
    if (state.phase !== "elsewhere") return;
    polling.current?.();
    polling.current = null;
    void denySigningRequest(state.requestId).catch(() => undefined);
    setState({ phase: "ready", prepared: state.prepared, at: Date.now(), note: "cancelled" });
  }

  const prepared = "prepared" in state ? state.prepared : undefined;
  return {
    state,
    sign,
    askElsewhere,
    stopElsewhere,
    retry: () => reload(),
    fingerprint: prepared?.words ?? [],
  };
}
