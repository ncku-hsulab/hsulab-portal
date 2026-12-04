import { CircleHelp } from "lucide-react";
import { useState } from "react";
import { cn } from "@/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { help, type HelpSection } from "./copy";
import { HelpDiagram } from "./diagrams";

/**
 * 說明: the apps' concepts in one scrollable dialog (a bottom sheet on phones), each section with
 * its own animated diagram. The text is docs/APP-KINDS.md's (copy.ts).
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent surface="adaptive" style={{ maxWidth: "36rem" }} className="gap-0 p-0">
        {/* No z-index: the dialog's ✕ (positioned later) stays above it. */}
        <div className="sticky top-0 bg-background/90 px-5 pt-5 pb-3 backdrop-blur-md">
          {/* The grab handle on phones, where this is a bottom sheet. */}
          <span
            aria-hidden
            className="mx-auto -mt-2 mb-2 block h-1 w-10 rounded-full bg-muted sm:hidden"
          />
          <DialogTitle className="pr-8 text-[19px] font-semibold">說明</DialogTitle>
          <DialogDescription className="mt-0.5 text-[13px] text-muted-foreground">
            應用的種類、連線方式與簽署。
          </DialogDescription>
        </div>
        <div className="grid gap-7 px-5 pt-2 pb-[calc(1.5rem+env(safe-area-inset-bottom))]">
          {sections.map((section) => (
            <section key={section.id} aria-labelledby={`help-${section.id}`}>
              <h3 id={`help-${section.id}`} className="text-[15px] font-semibold">
                {section.title}
              </h3>
              <HelpDiagram id={section.id} />
              <div className="grid gap-2 text-[14px] leading-relaxed text-foreground/90">
                {section.paragraphs.map((text) => (
                  <p key={text}>{text}</p>
                ))}
              </div>
            </section>
          ))}
        </div>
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
          "inline-flex h-10 items-center gap-1.5 rounded-full text-[15px] text-primary hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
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
