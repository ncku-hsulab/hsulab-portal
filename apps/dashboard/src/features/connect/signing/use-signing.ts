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
import { isObject, type JsonObject } from "./jcs";

/** A further document signed in the same review, after its own click (one per ceremony). */
export type FollowUp = {
  input: SigningInput;
  label: string;
  chainsFor?: (keyId: string) => unknown[];
};

/** Everything the click needs, computed before it (WebKit user activation). */
export type Prepared = {
  input: SigningInput;
  review: Review;
  chain: ChainPasskey[];
  /** The chain proof from the server's draft, kept exactly as sent. */
  chains?: unknown[];
  /** Or, for documents the dashboard writes, the proof of whichever key signed. */
  chainsFor?: (keyId: string) => unknown[];
  /** The six words shown under the review; by default those of the payload. */
  words?: string[];
  more?: FollowUp[];
};

export type SignState =
  | { phase: "preparing" }
  | {
      phase: "ready";
      prepared: Prepared & { words: string[] };
      note?: "cancelled" | "conflict" | "next";
      fresh?: Set<string>;
      /** Envelopes already signed in this review (before the follow-ups). */
      signed?: Envelope[];
    }
  | {
      phase: "waiting" | "uploading";
      prepared: Prepared & { words: string[] };
      signed?: Envelope[];
    }
  | { phase: "done"; prepared: Prepared & { words: string[] }; applied: Applied | void }
  | {
      phase: "error";
      message: string;
      notInChain?: boolean;
      prepared?: Prepared & { words: string[] };
    };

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
    return { input, review: describeChange(base, next, names), chain, chains: draft.chains, words };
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

const lines = (review: Review) => [
  review.sentence.map((phrase) => phrase.text).join(""),
  ...review.rows.map((row) => `${row.label}${row.value}`),
  ...review.also,
];

/**
 * One signature from review to upload. `prepare` runs when the review opens and again after a
 * 409 (never re-signed silently: the person signs the new version). `submit` uploads the
 * envelope; it is the policy upload, a request approval, an enrollment, and so on.
 */
export function useSigning(
  prepare: (() => Promise<Prepared>) | null,
  submit: (envelope: Envelope, more: Envelope[]) => Promise<Applied | void>,
) {
  const [state, setState] = useState<SignState>({ phase: "preparing" });
  const round = useRef(0);
  const submitRef = useRef(submit);
  useEffect(() => {
    submitRef.current = submit;
  });

  const load = useCallback(
    async (note?: "conflict", previous?: Review) => {
      if (!prepare) return;
      const mine = ++round.current;
      try {
        const base = await prepare();
        const prepared = { ...base, words: base.words ?? (await payloadWords(base.input.payload)) };
        if (mine !== round.current) return;
        const before = previous ? new Set(lines(previous)) : null;
        setState({
          phase: "ready",
          prepared,
          note,
          fresh: before
            ? new Set(lines(prepared.review).filter((line) => !before.has(line)))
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
    return () => void rounds.current++;
  }, [load]);

  const reload = (note?: "conflict", previous?: Review) => {
    setState({ phase: "preparing" });
    void load(note, previous);
  };

  /** Call straight from the click: the passkey prompt opens before any await. */
  function sign() {
    if (state.phase !== "ready") return;
    const { prepared } = state;
    const signed = state.signed ?? [];
    const step = signed.length === 0 ? prepared : prepared.more![signed.length - 1]!;
    const pending = requestSignature(step.input.challengeBytes, prepared.chain);
    setState({ phase: "waiting", prepared, signed });
    void pending
      .then(async (signature) => {
        const chains =
          "chains" in step && step.chains ? step.chains : step.chainsFor?.(signature.keyId);
        const envelope: Envelope = {
          payload: step.input.payload,
          signatures: [signature],
          ...(chains && chains.length ? { chains } : {}),
        };
        const all = [...signed, envelope];
        // One ceremony signs one challenge: each further document needs its own click.
        if (all.length < 1 + (prepared.more?.length ?? 0))
          return setState({ phase: "ready", prepared, note: "next", signed: all });
        setState({ phase: "uploading", prepared, signed: all });
        const applied = await submitRef.current(all[0]!, all.slice(1));
        setState({ phase: "done", prepared, applied });
      })
      .catch((failure: unknown) => {
        if (failure instanceof CeremonyCancelled)
          return setState({ phase: "ready", prepared, note: "cancelled", signed });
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
        setState({
          phase: "error",
          prepared,
          notInChain,
          message: errorMessage(failure, "簽署沒有完成，沒有任何變更。"),
        });
      });
  }

  const prepared = "prepared" in state ? state.prepared : undefined;
  return { state, sign, retry: () => reload(), fingerprint: prepared?.words ?? [] };
}
