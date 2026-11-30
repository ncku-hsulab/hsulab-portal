import { Check, Fingerprint, Info } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { useFocusLayout } from "@/app/focus-layout";
import { Button } from "@/components/ui/button";
import { LoginBackdrop } from "@/features/auth/components/login-backdrop";
import { cn } from "@/lib/utils";
import { useCeremonyEscape } from "./ceremony";

/*
 * The ceremony layout (v2, 2026-11-30): one centred column, a hero visual that shows who gets
 * what, one sentence, quiet details, and an action zone with three states:
 *
 * - idle: one large primary action, the exits as quiet text below it;
 * - waiting: the passkey prompt (a softly pulsing fingerprint ring, 「請在裝置上確認」); the
 *   rest dims and the exits are gone, so nothing can be dismissed mid-signature;
 * - done: a seal, one result sentence and a single 完成.
 *
 * Vertically centred on wide screens; on phones full-bleed with the action pinned at the
 * bottom (safe-area aware). The sign-in page's slow washes sit behind it. Every motion has a
 * still form under prefers-reduced-motion. The access-request approval is the first user; the
 * other ceremonies move onto it later.
 */

export type StagePhase = "idle" | "waiting" | "done";

export type QuietAction = { label: string; onClick: () => void; disabled?: boolean };

/** 「用 Touch ID 核准」 on Apple devices, 「用 Passkey 核准」 elsewhere. */
export function passkeyName(
  userAgent = typeof navigator === "undefined" ? "" : navigator.userAgent,
) {
  return /Macintosh|iPhone|iPad/.test(userAgent) ? "Touch ID" : "Passkey";
}

export function Ceremony({
  phase,
  eyebrow,
  hero,
  title,
  lead,
  meta,
  children,
  technical,
  notice,
  action,
  quiet = [],
  exit,
  waiting,
  done,
}: {
  phase: StagePhase;
  /** Where this is (「存取請求 · 23 小時後過期」). */
  eyebrow?: ReactNode;
  /** The focal visual: who and what. */
  hero: ReactNode;
  /** The one sentence of what happens. */
  title: ReactNode;
  /** A quiet line right under it (the requester's reason). */
  lead?: ReactNode;
  /** Choices that belong to the sentence (the duration chip). */
  meta?: ReactNode;
  /** Secondary details, subordinate to the sentence. */
  children?: ReactNode;
  /** Behind 「技術細節」: for people who compare fingerprints. */
  technical?: ReactNode;
  /** A warning or error right above the action. */
  notice?: ReactNode;
  action: {
    label: string;
    onClick: () => void;
    disabled?: boolean;
    icon?: ReactNode;
  };
  /** Quiet exits below the action (拒絕, 稍後再說). */
  quiet?: QuietAction[];
  /** What Esc does while idle (the side-effect-free exit). */
  exit?: () => void;
  waiting: { title: string; hint: string };
  done: { title: ReactNode; line?: ReactNode; label?: string; onDone: () => void };
}) {
  useFocusLayout();
  useCeremonyEscape(phase === "done" ? done.onDone : exit, phase !== "waiting");
  const reduced = Boolean(useReducedMotion());
  const enter = reduced
    ? { initial: false as const }
    : {
        initial: { opacity: 0, y: 12 },
        animate: { opacity: 1, y: 0 },
        transition: { duration: 0.36, ease: [0.22, 1, 0.36, 1] as const },
      };
  const heading = useRef<HTMLHeadingElement>(null);
  const finished = phase === "done";
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [finished]);

  return (
    <div className="relative flex min-h-dvh flex-col">
      <LoginBackdrop />
      <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col px-6 pt-[calc(2.5rem+env(safe-area-inset-top))] sm:justify-center sm:py-16">
        {phase === "done" ? (
          <motion.section
            key="done"
            {...enter}
            aria-live="polite"
            className="flex flex-col items-center text-center"
          >
            <Seal reduced={reduced} />
            <h1
              ref={heading}
              tabIndex={-1}
              className="mt-8 text-[28px] leading-[1.25] font-semibold tracking-tight text-balance outline-none sm:text-[32px]"
            >
              {done.title}
            </h1>
            {done.line && (
              <p className="mt-3 text-[16px] leading-relaxed text-pretty text-muted-foreground">
                {done.line}
              </p>
            )}
          </motion.section>
        ) : (
          <motion.section
            key="content"
            {...enter}
            aria-busy={phase === "waiting" || undefined}
            className="flex flex-col items-center text-center"
          >
            {/* Dimmed on its own element: motion owns the section's opacity. */}
            <div
              className={cn(
                "flex w-full flex-col items-center transition-opacity duration-300",
                phase === "waiting" && "pointer-events-none opacity-40 select-none",
              )}
            >
              {eyebrow && <p className="mb-8 text-[13px] text-muted-foreground">{eyebrow}</p>}
              {hero}
              <h1
                ref={heading}
                tabIndex={-1}
                className="mt-9 text-[26px] leading-[1.3] font-semibold tracking-tight text-balance outline-none sm:text-[30px]"
              >
                {title}
              </h1>
              {lead && (
                <p className="mt-2 text-[15px] leading-relaxed text-pretty text-muted-foreground">
                  {lead}
                </p>
              )}
              {meta && <div className="mt-5">{meta}</div>}
              {children && <div className="mt-10 grid w-full gap-8">{children}</div>}
              {technical && <Technical>{technical}</Technical>}
            </div>
          </motion.section>
        )}

        <div className="sticky bottom-0 z-10 mt-auto -mx-6 bg-linear-to-t from-background from-75% to-transparent px-6 pt-10 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:static sm:mx-0 sm:mt-12 sm:bg-none sm:p-0">
          <AnimatePresence mode="wait" initial={false}>
            {phase === "waiting" ? (
              <motion.output
                key="waiting"
                initial={reduced ? false : { opacity: 0, scale: 0.96 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.22 }}
                className="flex flex-col items-center gap-3 text-center"
              >
                <PasskeyRing reduced={reduced} />
                <p className="text-[17px] font-semibold">{waiting.title}</p>
                <p className="text-[14px] text-muted-foreground">{waiting.hint}</p>
              </motion.output>
            ) : (
              <motion.div
                key={phase}
                initial={reduced ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.18 }}
                className="flex flex-col items-center gap-3"
              >
                {phase === "idle" && notice && (
                  <div className="mb-2 w-full text-left">{notice}</div>
                )}
                {phase === "done" ? (
                  <Button
                    className="h-14 w-full rounded-full text-[16px] sm:w-72"
                    onClick={done.onDone}
                  >
                    {done.label ?? "完成"}
                  </Button>
                ) : (
                  <>
                    <Button
                      className="h-14 w-full rounded-full text-[16px] sm:w-72"
                      disabled={action.disabled}
                      onClick={action.onClick}
                    >
                      {action.icon}
                      {action.label}
                    </Button>
                    {quiet.length > 0 && (
                      <div className="flex items-center gap-1">
                        {quiet.map((item) => (
                          <Button
                            key={item.label}
                            type="button"
                            variant="ghost"
                            className="h-11 rounded-full px-4 text-[15px] text-muted-foreground hover:text-foreground"
                            disabled={item.disabled}
                            onClick={item.onClick}
                          >
                            {item.label}
                          </Button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}

/** 「技術細節」: closed by default, quiet, keyboard-native (<details>). */
function Technical({ children }: { children: ReactNode }) {
  return (
    <details className="group mt-8 w-full text-left">
      <summary className="mx-auto flex w-fit cursor-pointer list-none items-center gap-1.5 rounded-full px-3 py-2 text-[13px] text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <Info className="size-3.5" aria-hidden />
        技術細節
      </summary>
      <div className="mt-3 grid gap-2 text-center text-[13px] text-muted-foreground">
        {children}
      </div>
    </details>
  );
}

/** The waiting prompt: a fingerprint inside a ring that breathes; still under reduced motion. */
function PasskeyRing({ reduced }: { reduced: boolean }) {
  return (
    <span aria-hidden className="relative mb-1 grid size-16 place-items-center">
      {!reduced && (
        <motion.span
          className="absolute inset-0 rounded-full bg-primary/15"
          animate={{ scale: [1, 1.35], opacity: [0.7, 0] }}
          transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut" }}
        />
      )}
      <span className="relative grid size-16 place-items-center rounded-full bg-primary/10 text-primary">
        <Fingerprint className="size-8" strokeWidth={1.6} />
      </span>
    </span>
  );
}

/** The done seal: the circle settles and the check draws once. */
function Seal({ reduced }: { reduced: boolean }) {
  return (
    <span aria-hidden className="relative grid size-20 place-items-center">
      <motion.span
        className="absolute inset-0 rounded-full bg-success-soft"
        initial={reduced ? false : { scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 260, damping: 18 }}
      />
      {reduced ? (
        <Check className="relative size-9 text-success" strokeWidth={2.4} />
      ) : (
        <svg viewBox="0 0 24 24" className="relative size-9 text-success" fill="none">
          <motion.path
            d="M5 12.5l4.5 4.5L19 7.5"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.45, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
          />
        </svg>
      )}
    </span>
  );
}
