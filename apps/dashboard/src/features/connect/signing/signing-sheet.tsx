import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { Applied } from "../api/client";
import { CeremonyFrame, CeremonyOverlay, ceremonyPrimary, ResultMark } from "../lib/ceremony";
import type { Envelope } from "./ceremony";
import { passkeyHint, SignButton, SigningReview } from "./review";
import { useSigning, type Prepared, type SignState } from "./use-signing";

/**
 * A change whose last step is the signature (proposal §3.1), as a full-screen ceremony
 * (2026-11-30): an optional form, the review with the Touch ID button, then the result with one
 * 完成. Esc and 取消 leave without any change; while the passkey prompt or the upload is in
 * progress nothing dismisses it. The name stays for its many callers.
 */
export function SigningSheet({
  open,
  onOpenChange,
  title,
  description,
  machine,
  form,
  canContinue = true,
  continueLabel = "檢視並簽署",
  signLabel,
  doneTitle,
  showResult = true,
  prepare,
  submit,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  machine: string;
  /** Without a form the ceremony opens on the review. */
  form?: ReactNode;
  canContinue?: boolean;
  continueLabel?: string;
  signLabel?: string;
  /** The result's title when the document is not a machine policy (「已建立簽名鏈」). */
  doneTitle?: string;
  /**
   * false when the page underneath is itself the result (an approved request, an enrolled
   * machine): the ceremony closes on its own a moment after 「已生效」.
   */
  showResult?: boolean;
  /** Builds the signing input from the current form values; called when the review opens. */
  prepare: () => () => Promise<Prepared>;
  submit: (envelope: Envelope) => Promise<Applied | void>;
  onDone: (applied: Applied | void) => void;
}) {
  const [step, setStep] = useState<"form" | "review">(form ? "form" : "review");
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  // Reset to the first step whenever it opens again.
  useEffect(() => {
    if (open) {
      setStep(form ? "form" : "review");
      setRound((value) => value + 1);
      setBusy(false);
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only on opening
  }, [open]);
  const close = () => onOpenChange(false);
  const back = form ? () => setStep("form") : close;
  // The overlay's Esc is the current step's exit.
  const exitRef = useRef<() => void>(close);
  if (step === "form") exitRef.current = close;

  return (
    <CeremonyOverlay open={open} busy={busy} onCancel={() => exitRef.current()}>
      {step === "form" ? (
        <CeremonyFrame
          motionKey={`form-${round}`}
          eyebrow={machine}
          title={title}
          lead={description}
          exit={{ label: "取消", onExit: close }}
          actions={
            <Button
              type="button"
              className={ceremonyPrimary}
              disabled={!canContinue}
              onClick={() => {
                setRound((value) => value + 1);
                setStep("review");
              }}
            >
              {continueLabel}
            </Button>
          }
        >
          {form}
        </CeremonyFrame>
      ) : open ? (
        <ReviewStep
          key={round}
          round={round}
          title={title}
          description={description}
          machine={machine}
          prepare={prepare}
          submit={submit}
          signLabel={signLabel}
          doneTitle={doneTitle}
          showResult={showResult}
          onBusy={setBusy}
          exitRef={exitRef}
          onBack={back}
          backLabel={form ? "返回" : "取消"}
          onDone={(applied) => {
            close();
            onDone(applied);
          }}
        />
      ) : null}
    </CeremonyOverlay>
  );
}

/** The result's title: whether the machine already applied the signed version. */
export function resultTitle(applied: Applied | void, machine: string, fallback = "已簽署") {
  if (!applied) return fallback;
  if (applied.applied === "queued") return `已簽署，${machine} 上線後生效`;
  if (applied.applied === "sent") return `已簽署，等待 ${machine} 確認`;
  return `已生效 · ${machine}`;
}

const isBusy = (state: SignState) => state.phase === "waiting" || state.phase === "uploading";

function ReviewStep({
  round,
  title,
  description,
  machine,
  prepare,
  submit,
  signLabel,
  doneTitle,
  showResult,
  onBusy,
  exitRef,
  onBack,
  backLabel,
  onDone,
}: {
  round: number;
  title: string;
  description?: ReactNode;
  machine: string;
  prepare: () => () => Promise<Prepared>;
  submit: (envelope: Envelope) => Promise<Applied | void>;
  signLabel?: string;
  doneTitle?: string;
  showResult: boolean;
  onBusy: (busy: boolean) => void;
  /** What Esc does on this step: the exit, or 完成 on the result. */
  exitRef: { current: () => void };
  onBack: () => void;
  backLabel: string;
  onDone: (applied: Applied | void) => void;
}) {
  // Built once per review: the form values at the moment 檢視並簽署 was pressed.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- fixed for this review
  const preparer = useMemo(prepare, []);
  const signing = useSigning(preparer, submit);
  const { state } = signing;
  // Closing on its own after 「已生效」 must not be cut short either.
  const busy = isBusy(state) || (state.phase === "done" && !showResult);
  useEffect(() => onBusy(busy), [busy, onBusy]);
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
    exitRef.current = state.phase === "done" ? () => doneRef.current(state.applied) : onBack;
  });
  // Without a result screen, 「已生效」 shows on the button for a moment, then it closes.
  useEffect(() => {
    if (state.phase !== "done" || showResult) return;
    const applied = state.applied;
    const timer = window.setTimeout(() => doneRef.current(applied), 600);
    return () => window.clearTimeout(timer);
  }, [state, showResult]);

  if (state.phase === "done" && showResult) {
    const sentence = state.prepared.review.sentence.map((phrase) => phrase.text).join("");
    return (
      <CeremonyFrame
        motionKey={`done-${round}`}
        eyebrow={machine}
        title={
          <>
            <ResultMark />
            <span className="block">{resultTitle(state.applied, machine, doneTitle)}</span>
          </>
        }
        lead={sentence}
        actions={
          <Button
            type="button"
            className={ceremonyPrimary}
            onClick={() => doneRef.current(state.applied)}
          >
            完成
          </Button>
        }
      >
        <p className="text-[13px] text-muted-foreground">
          指紋{" "}
          <span className="font-mono text-foreground tabular-nums">
            {signing.fingerprint.join(" ")}
          </span>
        </p>
      </CeremonyFrame>
    );
  }

  return (
    <CeremonyFrame
      motionKey={`review-${round}`}
      eyebrow={machine}
      title={title}
      lead={description}
      busy={busy || state.phase === "done"}
      exit={{ label: backLabel, onExit: onBack }}
      hint={passkeyHint}
      actions={
        <SignButton
          state={state}
          label={signLabel}
          onSign={signing.sign}
          className={ceremonyPrimary}
        />
      }
    >
      <SigningReview
        state={state}
        fingerprint={signing.fingerprint}
        machine={machine}
        onRetry={signing.retry}
      />
    </CeremonyFrame>
  );
}
