import { Check } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { createContext, useContext, useEffect, useRef, type ReactNode } from "react";
import { useFocusLayout } from "@/app/focus-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/*
 * Ceremony screens (user decision, 2026-11-30): every confirmation or binding step, and every
 * step that ends in a Touch ID / passkey signature, fills the screen. No top bar, sidebar, tab
 * bar or back link; the exits are the step's own actions (拒絕, 稍後再說, 取消), Esc does what the
 * exit does, and nothing can be dismissed while a signed action is in progress. Large type, the
 * six words, generous space, no frames. On phones the actions are pinned at the bottom.
 *
 * Two hosts share one frame:
 * - `CeremonyScreen`, a route page (/connect/requests/<id>, /connect/enroll, /security/signing/link/…)
 *   that asks the shell for its focus layout;
 * - `CeremonyOverlay`, a full-screen dialog over any page (the signing step of a change made
 *   from machine detail, 簽名裝置, …).
 */

export type CeremonyExit = {
  label: string;
  onExit: () => void;
};

/** The primary action's size: full width beside the exit on phones, natural on wider screens. */
export const ceremonyPrimary =
  "h-12 min-w-0 flex-1 rounded-full text-[15px] sm:min-w-44 sm:flex-none";
/** A secondary action next to the primary one (拒絕). */
export const ceremonySecondary = "h-12 rounded-full px-4 text-[15px]";

export function CeremonyFrame({
  eyebrow,
  title,
  lead,
  children,
  exit,
  actions,
  hint,
  busy = false,
  motionKey,
  titleWrap,
}: {
  /** Where this step belongs (「存取請求」, 「加入機器 · 2/4」), in place of the nav. */
  eyebrow?: ReactNode;
  title: ReactNode;
  lead?: ReactNode;
  children?: ReactNode;
  /** The way out without side effects; Esc does the same. Absent on a result screen. */
  exit?: CeremonyExit;
  /** The primary action (and any secondary one) at the bottom. */
  actions?: ReactNode;
  /** One quiet line under the actions (「會要求 Touch ID…」). */
  hint?: ReactNode;
  /** A signed action is in progress: the exit is disabled. */
  busy?: boolean;
  /** Changing it replays the short enter motion (a new step). */
  motionKey?: string;
  /** Wraps the heading; inside an overlay it becomes the dialog's title by default. */
  titleWrap?: (heading: ReactNode) => ReactNode;
}) {
  const inOverlay = useContext(OverlayContext);
  const wrap = titleWrap ?? (inOverlay ? dialogTitle : (node: ReactNode) => node);
  const reduced = useReducedMotion();
  const heading = useRef<HTMLHeadingElement>(null);
  // Each step starts at its heading, for keyboard and screen-reader users alike.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [motionKey]);
  return (
    <div className="flex min-h-dvh flex-col">
      <motion.div
        key={motionKey}
        initial={reduced ? false : { opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
        className="mx-auto w-full max-w-2xl flex-1 px-5 pt-[calc(2.25rem+env(safe-area-inset-top))] pb-10 sm:px-8 sm:pt-20"
      >
        {eyebrow && <div className="mb-3 text-[13px] text-muted-foreground">{eyebrow}</div>}
        {wrap(
          <h1
            ref={heading}
            tabIndex={-1}
            className="text-[28px] leading-[1.2] font-semibold tracking-tight text-balance outline-none sm:text-[34px]"
          >
            {title}
          </h1>,
        )}
        {lead && (
          <div className="mt-3 text-[16px] leading-relaxed text-pretty text-muted-foreground">
            {lead}
          </div>
        )}
        {children && <div className="mt-10 grid gap-10">{children}</div>}
      </motion.div>
      {(exit || actions) && (
        <div className="sticky bottom-0 z-10 bg-background/95 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-sm sm:pb-8">
          <div className="mx-auto flex w-full max-w-2xl items-center gap-2 px-5 sm:px-8">
            {exit && (
              <Button
                type="button"
                variant="ghost"
                className="h-12 shrink-0 rounded-full px-4 text-[15px]"
                disabled={busy}
                onClick={exit.onExit}
              >
                {exit.label}
              </Button>
            )}
            <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2">
              {actions}
            </div>
          </div>
          {hint && (
            <p className="mx-auto mt-2 w-full max-w-2xl px-5 text-right text-[12px] text-muted-foreground sm:px-8">
              {hint}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

const OverlayContext = createContext(false);

/** Esc does what the exit does, unless a dialog of its own is open or the step is busy. */
export function useCeremonyEscape(onEscape: (() => void) | undefined, enabled: boolean) {
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });
  useEffect(() => {
    if (!enabled) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !latest.current) return;
      // A dialog or menu on top handles its own Esc.
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      latest.current();
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [enabled]);
}

/** A route page shown as a ceremony: the shell hides its navigation while it is open. */
export function CeremonyScreen(props: Parameters<typeof CeremonyFrame>[0]) {
  useFocusLayout();
  useCeremonyEscape(props.exit?.onExit, Boolean(props.exit) && !props.busy);
  return <CeremonyFrame {...props} />;
}

/**
 * A ceremony over the current page. `onCancel` is the exit (and Esc); while `busy` nothing
 * dismisses it. Pointer-downs outside cannot happen: it covers the screen.
 */
export function CeremonyOverlay({
  open,
  busy,
  onCancel,
  children,
}: {
  open: boolean;
  busy: boolean;
  onCancel: () => void;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Esc while signing does nothing; otherwise it closes through onOpenChange (the exit).
          onEscapeKeyDown={(event) => busy && event.preventDefault()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          className="fixed inset-0 z-50 overflow-x-hidden overflow-y-auto overscroll-contain bg-background outline-none"
        >
          <OverlayContext.Provider value>{children}</OverlayContext.Provider>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** The overlay's heading as its dialog title. */
export const dialogTitle = (heading: ReactNode) => (
  <DialogPrimitive.Title asChild>{heading}</DialogPrimitive.Title>
);

/** The calm check above a result screen's title. */
export function ResultMark({ tone = "good" }: { tone?: "good" | "quiet" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mb-5 grid size-12 place-items-center rounded-full",
        tone === "good" ? "bg-success-soft text-success" : "bg-muted text-muted-foreground",
      )}
    >
      <Check className="size-6" />
    </span>
  );
}
