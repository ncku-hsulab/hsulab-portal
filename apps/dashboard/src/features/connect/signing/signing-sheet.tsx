import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { EditSheet } from "@/components/edit-sheet";
import { Button } from "@/components/ui/button";
import type { Applied } from "../api/client";
import type { Envelope } from "./ceremony";
import { SignFooter, SigningReview } from "./review";
import { useSigning, type Prepared } from "./use-signing";

/**
 * A sheet whose last step is the signature (proposal §3.1): an optional form, then the review
 * in the same sheet, never a second modal. The steps slide inside the clipped sheet; under
 * reduced motion they fade.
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
  prepare,
  submit,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: ReactNode;
  machine: string;
  /** Without a form the sheet opens on the review. */
  form?: ReactNode;
  canContinue?: boolean;
  continueLabel?: string;
  signLabel?: string;
  /** Builds the signing input from the current form values; called when the review opens. */
  prepare: () => () => Promise<Prepared>;
  submit: (envelope: Envelope, more: Envelope[]) => Promise<Applied | void>;
  onDone: (applied: Applied | void) => void;
}) {
  const [step, setStep] = useState<"form" | "review">(form ? "form" : "review");
  const [round, setRound] = useState(0);
  // Reset to the first step whenever the sheet opens again.
  useEffect(() => {
    if (open) {
      setStep(form ? "form" : "review");
      setRound((value) => value + 1);
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- only on opening
  }, [open]);
  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      description={description}
      footer={
        step === "form" ? (
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              className="h-11 rounded-full"
              onClick={() => onOpenChange(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              className="h-11 min-w-32 rounded-full"
              disabled={!canContinue}
              onClick={() => {
                setRound((value) => value + 1);
                setStep("review");
              }}
            >
              {continueLabel}
            </Button>
          </div>
        ) : undefined
      }
    >
      <Steps step={step}>
        {step === "form" ? (
          form
        ) : open ? (
          <ReviewStep
            key={round}
            machine={machine}
            prepare={prepare}
            submit={submit}
            signLabel={signLabel}
            onBack={() => (form ? setStep("form") : onOpenChange(false))}
            backLabel={form ? "返回" : "取消"}
            onDone={(applied) => {
              onOpenChange(false);
              onDone(applied);
            }}
          />
        ) : null}
      </Steps>
    </EditSheet>
  );
}

function Steps({ step, children }: { step: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <div className="overflow-x-hidden">
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.div
          key={step}
          initial={reduced ? { opacity: 0 } : { opacity: 0, x: step === "review" ? 24 : -24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, x: step === "review" ? -24 : 24 }}
          transition={{ duration: reduced ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/**
 * The review step. EditSheet's footer belongs to the sheet, so this step draws its own
 * buttons at the end of the body, kept in view by `sticky`.
 */
function ReviewStep({
  machine,
  prepare,
  submit,
  signLabel,
  onBack,
  backLabel,
  onDone,
}: {
  machine: string;
  prepare: () => () => Promise<Prepared>;
  submit: (envelope: Envelope, more: Envelope[]) => Promise<Applied | void>;
  signLabel?: string;
  onBack: () => void;
  backLabel: string;
  onDone: (applied: Applied | void) => void;
}) {
  // Built once per review: the form values at the moment 檢視並簽署 was pressed.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- fixed for this review
  const preparer = useMemo(prepare, []);
  const signing = useSigning(preparer, submit);
  const { state } = signing;
  const doneRef = useRef(onDone);
  useEffect(() => {
    doneRef.current = onDone;
  });
  // 「已生效」 shows on the button for a moment, then the sheet closes.
  useEffect(() => {
    if (state.phase !== "done") return;
    const applied = state.applied;
    const timer = window.setTimeout(() => doneRef.current(applied), 600);
    return () => window.clearTimeout(timer);
  }, [state]);
  return (
    <div className="grid gap-6">
      <SigningReview
        state={state}
        fingerprint={signing.fingerprint}
        machine={machine}
        onRetry={signing.retry}
      />
      <div className="sticky bottom-0 -mx-5 bg-background/95 px-5 pt-3 pb-1 backdrop-blur">
        <SignFooter
          state={state}
          label={signLabel}
          onBack={onBack}
          backLabel={backLabel}
          onSign={signing.sign}
        />
      </div>
    </div>
  );
}
