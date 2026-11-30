import { useEffect, useRef, useState, type ReactNode } from "react";
import { EditSheet } from "@/components/edit-sheet";
import type { Applied } from "../api/client";
import { CeremonyOverlay } from "../lib/ceremony";
import { FlowHero, type HeroNode } from "../lib/ceremony-stage";
import type { Envelope } from "./ceremony";
import { SignStage } from "./sign-stage";
import type { Prepared } from "./use-signing";

/**
 * A change whose last step is a signature (2026-11-30): an optional form in the normal side
 * sheet, then the review and the Touch ID as a full-screen ceremony, then the result with one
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
  hero,
  link,
  prepare,
  submit,
  onDone,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The sheet's title, and the ceremony's eyebrow. */
  title: string;
  description?: ReactNode;
  machine: string;
  /** Without a form the ceremony opens directly. */
  form?: ReactNode;
  canContinue?: boolean;
  continueLabel?: string;
  signLabel?: string;
  /** The result's title when the document is not a machine policy (「已建立簽名鏈」). */
  doneTitle?: string;
  /** false when the page underneath is itself the result (an approved request). */
  showResult?: boolean;
  /** The hero's two ends; by default you → the machine. */
  hero?: { from: HeroNode; to: HeroNode };
  /** The hero link's short label (分享, 服務, 設定). */
  link?: string;
  /** Builds the signing input from the current form values; called when the review opens. */
  prepare: () => () => Promise<Prepared>;
  submit: (envelope: Envelope) => Promise<Applied | void>;
  onDone: (applied: Applied | void) => void;
}) {
  const [step, setStep] = useState<"form" | "review">(form ? "form" : "review");
  const [round, setRound] = useState(0);
  const [busy, setBusy] = useState(false);
  // Every opening starts from the first step.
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
  const exitRef = useRef<() => void>(close);
  const ends = hero ?? {
    from: { kind: "chain", label: "你的簽名" } as HeroNode,
    to: { kind: "machine", label: machine } as HeroNode,
  };

  return (
    <>
      {form && (
        <EditSheet
          open={open && step === "form"}
          onOpenChange={(next) => !next && close()}
          title={title}
          description={description}
          submitLabel={continueLabel}
          disabled={!canContinue}
          onSubmit={() => {
            setRound((value) => value + 1);
            setStep("review");
          }}
        >
          {form}
        </EditSheet>
      )}
      <CeremonyOverlay
        open={open && step === "review"}
        busy={busy}
        onCancel={() => exitRef.current()}
      >
        {open && step === "review" && (
          <SignStage
            key={round}
            eyebrow={title}
            machine={machine}
            hero={(phase) => (
              <FlowHero from={ends.from} to={ends.to} link={link ?? "簽署"} phase={phase} />
            )}
            prepare={prepare()}
            submit={submit}
            signLabel={signLabel}
            doneTitle={doneTitle}
            showResult={showResult}
            backLabel={form ? "返回修改" : "取消"}
            onBack={back}
            onBusy={setBusy}
            exitRef={exitRef}
            onFinish={(applied) => {
              close();
              onDone(applied);
            }}
          >
            {!form && description && (
              <p className="text-[14px] text-pretty text-muted-foreground">{description}</p>
            )}
          </SignStage>
        )}
      </CeremonyOverlay>
    </>
  );
}
