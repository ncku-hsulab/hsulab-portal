import { ChevronLeft, ChevronRight, CircleHelp } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useState } from "react";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@ncku-hsulab/ui/dialog";
import { help, type HelpSection } from "./copy";
import { HelpDiagram } from "./diagrams";

/**
 * 說明: the apps' concepts, one section at a time (left/right, like the picker it explains),
 * each with its own animated diagram; a bottom sheet on phones. The text is docs/APP-KINDS.md's
 * (copy.ts), and never the picker's own words.
 */
export function AppKindsHelp({
  open,
  onOpenChange,
  only,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Just these sections (e.g. the 連線 step's), in their usual order. */
  only?: HelpSection["id"][];
}) {
  const sections = only ? help.filter((section) => only.includes(section.id)) : help;
  const [index, setIndex] = useState(0);
  const reduced = useReducedMotion();
  const at = Math.min(index, sections.length - 1);
  const section = sections[at]!;
  const many = sections.length > 1;
  const move = (step: number) =>
    setIndex((current) => Math.max(0, Math.min(sections.length - 1, current + step)));
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // The next opening starts from the first section again.
        if (!next) setIndex(0);
        onOpenChange(next);
      }}
    >
      <DialogContent
        surface="adaptive"
        style={{ maxWidth: "36rem" }}
        className="gap-0 p-0"
        onKeyDown={(event) => {
          if (event.key === "ArrowRight") move(1);
          if (event.key === "ArrowLeft") move(-1);
        }}
      >
        <div className="px-5 pt-5 pb-2">
          {/* The grab handle on phones, where this is a bottom sheet. */}
          <span
            aria-hidden
            className="mx-auto -mt-2 mb-2 block h-1 w-10 rounded-full bg-muted sm:hidden"
          />
          <DialogTitle className="pr-8 text-[19px] font-semibold">說明</DialogTitle>
          <DialogDescription className="sr-only">應用的種類、連線方式與簽署。</DialogDescription>
        </div>
        <div className="min-h-[22rem] px-5" aria-live="polite">
          <AnimatePresence mode="wait" initial={false}>
            <m.section
              key={section.id}
              aria-labelledby={`help-${section.id}`}
              initial={reduced ? false : { opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={reduced ? undefined : { opacity: 0 }}
              transition={{ duration: 0.12 }}
            >
              <h3 id={`help-${section.id}`} className="text-[15px] font-semibold">
                {section.title}
              </h3>
              <HelpDiagram id={section.id} bare className="my-2" />
              <div className="grid gap-2 text-[14px] leading-relaxed text-foreground/90">
                {section.paragraphs.map((text) => (
                  <p key={text}>{text}</p>
                ))}
              </div>
            </m.section>
          </AnimatePresence>
        </div>
        {many && (
          <div className="flex items-center justify-between gap-3 px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
            <button
              type="button"
              onClick={() => move(-1)}
              disabled={at === 0}
              aria-label="上一則"
              className="grid size-10 place-items-center rounded-full text-primary hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-30"
            >
              <ChevronLeft className="size-5" aria-hidden />
            </button>
            <div className="flex gap-1.5" role="group" aria-label="說明的段落">
              {sections.map((item, position) => (
                <button
                  key={item.id}
                  type="button"
                  aria-label={item.title}
                  aria-current={position === at ? "step" : undefined}
                  onClick={() => setIndex(position)}
                  className="grid size-8 place-items-center rounded-full focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                >
                  <span
                    className={cn(
                      "block h-1.5 rounded-full transition-all",
                      position === at ? "w-4 bg-primary" : "w-1.5 bg-muted-foreground/40",
                    )}
                  />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => move(1)}
              disabled={at === sections.length - 1}
              aria-label="下一則"
              className="grid size-10 place-items-center rounded-full text-primary hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-30"
            >
              <ChevronRight className="size-5" aria-hidden />
            </button>
          </div>
        )}
        {!many && <div className="pb-[calc(1.5rem+env(safe-area-inset-bottom))]" />}
      </DialogContent>
    </Dialog>
  );
}

/** The 說明 button and its dialog, for a header's actions or a step. */
export function AppKindsHelpButton({
  only,
  label = "說明",
  compact = false,
}: {
  only?: HelpSection["id"][];
  label?: string;
  /** A header action: the icon alone below 1024 px (the phone bar), with its label above. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        className={cn(
          "inline-flex h-10 items-center gap-1.5 rounded-full text-[15px] text-primary hover:bg-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          // In a phone's top bar it is the icon alone, so the title keeps its room.
          compact ? "w-10 justify-center lg:w-auto lg:px-3" : "px-3",
        )}
      >
        <CircleHelp className="size-[18px] shrink-0" aria-hidden />
        <span className={compact ? "max-lg:sr-only" : undefined}>{label}</span>
      </button>
      <AppKindsHelp open={open} onOpenChange={setOpen} only={only} />
    </>
  );
}
