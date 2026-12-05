import { PasskeyIcon } from "@/components/passkey-icon";
import { Check, Clock, Info, KeyRound, Laptop, Minus, Server, UserRound, X } from "lucide-react";
import { m, useIsPresent, useReducedMotion } from "motion/react";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFocusLayout } from "@/app/focus-layout";
import { InitialAvatar } from "@/components/initial-avatar";
import { Button } from "@/components/ui/button";
import { LoginBackdrop } from "@/features/auth/components/login-backdrop";
import { cn } from "@/lib/utils";
import { dialogTitle, OverlayContext, useCeremonyEscape } from "./ceremony";

/*
 * The ceremony layout (v2, approved 2026-11-30) for every confirmation, binding and signing
 * step: one centred column, a hero visual that shows who gets what, one plain sentence, quiet
 * details, 技術細節 for fingerprints, and an action zone with three states:
 *
 * - idle: one large primary action, the exits as quiet text below it;
 * - waiting: the passkey prompt (a softly pulsing fingerprint ring, 「請在裝置上確認」); the
 *   rest dims and the exits are gone, so nothing can be dismissed mid-signature;
 * - done: a seal (or a quiet mark), one result sentence, 完成, and any 復原.
 *
 * Vertically centred on wide screens; on phones full-bleed with the action pinned at the
 * bottom (safe-area aware). The sign-in page's slow washes sit behind it. Every motion has a
 * still form under prefers-reduced-motion. As a route page it asks the shell for the focus
 * layout and handles Esc; inside `CeremonyOverlay` the dialog does both.
 */

export type StagePhase = "idle" | "waiting" | "done";

export type QuietAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  tone?: "default" | "destructive";
};

export type StageAction = {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  icon?: ReactNode;
  tone?: "default" | "destructive";
};

/**
 * The waiting copy every signature shares. It says Passkey, never a sensor (Touch ID, Face ID,
 * Windows Hello): which one asks is up to the device (user decision, 2026-12-02).
 */
export function passkeyWaiting(uploading: boolean) {
  return uploading
    ? { title: "正在送出…", hint: "請不要關閉這一頁" }
    : { title: "請用 Passkey 確認", hint: "依裝置的提示操作" };
}

export const primaryClass = "h-14 w-full rounded-full text-[16px] sm:w-72";

const ease = [0.22, 1, 0.36, 1] as const;

/**
 * The enter choreography: the section fades in (sliding from the side for a new step of the same
 * flow, rising otherwise) and its parts follow one after another: eyebrow, visual, title,
 * details, action. Nothing moves under reduced motion.
 */
function enterMotion(reduced: boolean, from?: "right" | "left") {
  if (reduced) return { section: { initial: false as const }, item: {} };
  const offset = from === "right" ? { x: 40 } : from === "left" ? { x: -40 } : { y: 12 };
  return {
    section: {
      initial: "initial",
      animate: "animate",
      variants: {
        initial: { opacity: 0, ...offset },
        animate: {
          opacity: 1,
          x: 0,
          y: 0,
          transition: { duration: 0.36, ease, staggerChildren: 0.07, delayChildren: 0.04 },
        },
      },
    },
    item: {
      variants: {
        initial: { opacity: 0, y: 10 },
        animate: { opacity: 1, y: 0, transition: { duration: 0.34, ease } },
      },
    },
  };
}

/**
 * The result's choreography (2026-12-06): one sequence, no slide. The column fades in, the seal
 * springs in, then the title, the line and 完成 follow. Nothing moves under reduced motion.
 */
function doneMotion(reduced: boolean) {
  if (reduced) return { section: { initial: false as const }, seal: {}, item: {} };
  return {
    section: {
      initial: "initial",
      animate: "animate",
      variants: {
        initial: { opacity: 0 },
        animate: { opacity: 1, transition: { duration: 0.18, staggerChildren: 0.09 } },
      },
    },
    seal: {
      variants: {
        initial: { opacity: 0, scale: 0.6 },
        animate: {
          opacity: 1,
          scale: 1,
          transition: { type: "spring" as const, stiffness: 420, damping: 24, mass: 0.8 },
        },
      },
    },
    item: {
      variants: {
        initial: { opacity: 0, y: 6 },
        animate: { opacity: 1, y: 0, transition: { duration: 0.32, ease } },
      },
    },
  };
}

export function Ceremony({
  phase,
  stepKey = "content",
  eyebrow,
  hero,
  title,
  lead,
  meta,
  children,
  technical,
  notice,
  problem,
  action,
  actionNode,
  quiet = [],
  exit,
  waiting = passkeyWaiting(false),
  done,
  enterFrom,
  still = false,
}: {
  phase: StagePhase;
  /** Changes replay the short enter motion (a new step of the same ceremony). */
  stepKey?: string;
  /** A step of a multi-step flow slides in from this side (in sync with its progress bar). */
  enterFrom?: "right" | "left";
  /**
   * No enter motion: this replaces a placeholder of the same step already on screen (the same
   * layout, now loaded), so it must not fade or slide in again.
   */
  still?: boolean;
  /** Where this is (「存取請求 · 23 小時後失效」). */
  eyebrow?: ReactNode;
  /** The focal visual: who and what (usually `FlowHero`). */
  hero?: ReactNode;
  /** The one sentence of what happens. */
  title: ReactNode;
  /** A quiet line right under it. */
  lead?: ReactNode;
  /** Choices that belong to the sentence (the duration chip). */
  meta?: ReactNode;
  /** Secondary details, subordinate to the sentence. */
  children?: ReactNode;
  /** Behind 「技術細節」: for people who compare fingerprints. */
  technical?: ReactNode;
  /** A warning right above the action. */
  notice?: ReactNode;
  /** What went wrong, one line right under the action (which is then the fix, 2026-12-06). */
  problem?: ReactNode;
  action?: StageAction;
  /** A primary control that is not a button (press and hold). */
  actionNode?: ReactNode;
  /** Quiet exits and side actions below the primary one (拒絕, 稍後再說). */
  quiet?: QuietAction[];
  /** What Esc does while idle (the side-effect-free exit). */
  exit?: () => void;
  /**
   * The waiting screen. `icon` replaces the Passkey mark when nothing asks for a Passkey (this
   * browser signing, another device approving); `cancel` is the one way out of a long wait.
   */
  waiting?: {
    title: string;
    hint: string;
    icon?: ReactNode;
    cancel?: { label: string; onClick: () => void };
  };
  done?: {
    title: ReactNode;
    line?: ReactNode;
    /**
     * good: the seal; pending: the seal still waiting (a signed change the machine is still
     * applying), which draws its check when it turns good; quiet: a muted mark for an ending
     * that is not a success.
     */
    tone?: "good" | "pending" | "quiet" | "stop";
    label?: string;
    onDone: () => void;
    quiet?: QuietAction[];
    notice?: ReactNode;
    children?: ReactNode;
  };
}) {
  const inOverlay = useContext(OverlayContext);
  const inRoute = useContext(RouteContext) !== null;
  const route = !inOverlay && inRoute;
  useFocusLayout(!inOverlay);
  useCeremonyEscape(phase === "done" ? done?.onDone : exit, !inOverlay && phase !== "waiting");
  const reduced = Boolean(useReducedMotion());
  const { section: enter, item } = enterMotion(reduced || still, enterFrom);
  const ending = doneMotion(reduced);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusKey = phase === "done" ? "done" : stepKey;
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [focusKey]);
  const wrap = inOverlay ? dialogTitle : (node: ReactNode) => node;
  const finished = phase === "done" && done;

  const body = (
    <div className={cn("relative flex flex-col", route ? "flex-1" : "min-h-dvh")}>
      {!route && <LoginBackdrop />}
      <div className="mx-auto flex w-full max-w-[560px] flex-1 flex-col px-6 pt-[var(--ceremony-top,calc(2.5rem+env(safe-area-inset-top)))] sm:justify-center-safe sm:py-16">
        {finished ? (
          <m.section
            key={`done-${stepKey}`}
            {...ending.section}
            aria-live="polite"
            className="flex w-full flex-col items-center text-center"
          >
            {eyebrow && (
              <m.div {...ending.item} className="mb-8 text-[13px] text-muted-foreground">
                {eyebrow}
              </m.div>
            )}
            <m.div {...ending.seal}>
              <Seal reduced={reduced} tone={finished.tone ?? "good"} />
            </m.div>
            <m.div {...ending.item} className="mt-8 w-full">
              {wrap(
                <h1
                  ref={heading}
                  tabIndex={-1}
                  className="text-[28px] leading-[1.25] font-semibold tracking-tight text-balance [overflow-wrap:anywhere] outline-none sm:text-[32px]"
                >
                  {/* A title that changes in place (套用中… → 已生效) fades, the heading stays. */}
                  <m.span
                    key={typeof finished.title === "string" ? finished.title : "title"}
                    initial={reduced ? false : { opacity: 0 }}
                    animate={{ opacity: 1 }}
                    transition={{ duration: 0.24 }}
                    className="inline-block"
                  >
                    {finished.title}
                  </m.span>
                </h1>,
              )}
            </m.div>
            {finished.line && (
              <m.p
                {...ending.item}
                className="mt-3 w-full text-[16px] leading-relaxed text-pretty [overflow-wrap:anywhere] text-muted-foreground"
              >
                {finished.line}
              </m.p>
            )}
            {finished.children && (
              <m.div {...ending.item} className="mt-10 grid w-full gap-8">
                {finished.children}
              </m.div>
            )}
          </m.section>
        ) : (
          <m.section
            key={stepKey}
            {...enter}
            aria-busy={phase === "waiting" || undefined}
            className="flex flex-col items-center text-center"
          >
            {/* While signing, everything but the visual dims (on inner elements: motion owns the
                items' opacity); the visual keeps its travelling dot clearly in view. */}
            <div
              className={cn(
                "flex w-full flex-col items-center [&>*>*]:transition-opacity [&>*>*]:duration-300",
                phase === "waiting" &&
                  "pointer-events-none select-none [&>*:not([data-hero])>*]:opacity-40",
              )}
            >
              {eyebrow && (
                <m.div {...item} className="mb-8 text-[13px] text-muted-foreground">
                  {eyebrow}
                </m.div>
              )}
              {hero && (
                <m.div {...item} data-hero className="flex w-full justify-center">
                  {hero}
                </m.div>
              )}
              <m.div {...item} className={cn("w-full", hero && "mt-9")}>
                {wrap(
                  <h1
                    ref={heading}
                    tabIndex={-1}
                    className="text-[26px] leading-[1.3] font-semibold tracking-tight text-balance outline-none sm:text-[30px]"
                  >
                    {title}
                  </h1>,
                )}
                {lead && (
                  <p className="mt-2 text-[15px] leading-relaxed text-pretty text-muted-foreground">
                    {lead}
                  </p>
                )}
              </m.div>
              {meta && (
                <m.div {...item} className="mt-5">
                  {meta}
                </m.div>
              )}
              {children && (
                <m.div {...item} className="mt-10 grid w-full gap-8">
                  {children}
                </m.div>
              )}
              {technical && (
                <m.div {...item} className="w-full">
                  <Technical>{technical}</Technical>
                </m.div>
              )}
            </div>
          </m.section>
        )}

        <div className="sticky bottom-0 z-10 mt-auto -mx-6 bg-linear-to-t from-background from-75% to-transparent px-6 pt-10 pb-[calc(1.25rem+env(safe-area-inset-bottom))] sm:static sm:mx-0 sm:mt-12 sm:bg-none sm:p-0">
          {/* No exit animation: the exits must be gone the moment a signature starts. */}
          {phase === "waiting" ? (
            <m.output
              key="waiting"
              initial={reduced ? false : { opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              transition={{ duration: 0.22 }}
              className="flex flex-col items-center gap-3 text-center"
            >
              <PasskeyRing reduced={reduced} icon={waiting.icon} />
              <p className="text-[17px] font-semibold">{waiting.title}</p>
              <p className="text-[14px] text-muted-foreground">{waiting.hint}</p>
              {waiting.cancel && (
                <button
                  type="button"
                  className="mt-1 h-11 rounded-full px-5 text-[15px] font-medium text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  onClick={waiting.cancel.onClick}
                >
                  {waiting.cancel.label}
                </button>
              )}
            </m.output>
          ) : (
            <m.div
              key={finished ? `done-${stepKey}` : `idle-${stepKey}`}
              initial={reduced || still ? false : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.3, ease, delay: reduced ? 0 : finished ? 0.32 : 0.22 }}
              className="flex flex-col items-center gap-3"
            >
              {(finished ? finished.notice : notice) && (
                <div className="mb-2 w-full text-left">{finished ? finished.notice : notice}</div>
              )}
              {finished ? (
                <Button className={primaryClass} onClick={finished.onDone}>
                  {finished.label ?? "完成"}
                </Button>
              ) : (
                (actionNode ??
                (action && (
                  <Button
                    className={primaryClass}
                    variant={action.tone === "destructive" ? "destructive" : "default"}
                    disabled={action.disabled}
                    onClick={action.onClick}
                  >
                    {action.icon}
                    {action.label}
                  </Button>
                )))
              )}
              {!finished && problem && (
                <p
                  role="alert"
                  className="max-w-sm text-center text-[14px] text-pretty text-destructive"
                >
                  {problem}
                </p>
              )}
              <QuietRow items={finished ? (finished.quiet ?? []) : quiet} />
            </m.div>
          )}
        </div>
      </div>
    </div>
  );
  return inOverlay || route ? body : <CeremonyLayer reduced={reduced}>{body}</CeremonyLayer>;
}

/** Inside a `CeremonyRoute`: where its persistent header (a step bar) is drawn. */
const RouteContext = createContext<{ header: HTMLElement | null } | null>(null);

/**
 * A route made of several ceremony steps (enroll, a device link, a request): one layer for the
 * whole route, so moving between steps, or into an inserted step like 「先建立你的簽名裝置」,
 * swaps the column inside it instead of closing one layer and fading in another. The layer
 * holds the backdrop and a header slot (`CeremonyHeader`) that stays put while steps slide.
 */
export function CeremonyRoute({ children }: { children: ReactNode }) {
  const reduced = Boolean(useReducedMotion());
  useFocusLayout();
  const [header, setHeader] = useState<HTMLElement | null>(null);
  return (
    <CeremonyLayer reduced={reduced}>
      <div className="relative flex min-h-full flex-col">
        <LoginBackdrop />
        <div
          ref={setHeader}
          className="peer flex justify-center px-6 pt-[calc(1.5rem+env(safe-area-inset-top))] empty:hidden"
        />
        <div className="flex flex-1 flex-col peer-[:not(:empty)]:[--ceremony-top:1.75rem]">
          <RouteContext.Provider value={{ header }}>{children}</RouteContext.Provider>
        </div>
      </div>
    </CeremonyLayer>
  );
}

/** Content for the route's header slot; it stays mounted (and still) across step changes. */
export function CeremonyHeader({ children }: { children: ReactNode }) {
  const header = useContext(RouteContext)?.header;
  return header ? createPortal(children, header) : null;
}

/**
 * A route ceremony covers the whole window in its own layer instead of reshaping the shell
 * underneath, so nothing reflows when it opens or closes (the shell used to drop its sidebar
 * while the previous page was still on screen, which made the page jump). The layer sits in
 * <body>, out of the page transition's transform, fades in on open, and fades out while the
 * page that holds it leaves, revealing the shell that never moved.
 */
function CeremonyLayer({ reduced, children }: { reduced: boolean; children: ReactNode }) {
  const present = useIsPresent();
  return createPortal(
    <m.div
      role="presentation"
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: present ? 1 : 0 }}
      transition={{ duration: reduced ? 0 : present ? 0.22 : 0.14, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-40 overflow-x-hidden overflow-y-auto overscroll-contain bg-background"
    >
      {children}
    </m.div>,
    document.body,
  );
}

function QuietRow({ items }: { items: QuietAction[] }) {
  if (!items.length) return null;
  return (
    <div className="flex flex-wrap items-center justify-center gap-1">
      {items.map((item) => (
        <Button
          key={item.label}
          type="button"
          variant="ghost"
          className={cn(
            "h-11 rounded-full px-4 text-[15px]",
            item.tone === "destructive"
              ? "text-destructive hover:bg-destructive/10 hover:text-destructive"
              : "text-muted-foreground hover:text-foreground",
          )}
          disabled={item.disabled}
          onClick={item.onClick}
        >
          {item.label}
        </Button>
      ))}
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

/**
 * The fingerprint of a signed document, labelled for what it is. `notice`: a new grant, whose
 * words the owner's other machines show in their system notice; nothing else raises one.
 */
export function SignedFingerprint({
  words,
  notice = false,
}: {
  words: string[];
  notice?: boolean;
}) {
  return (
    <>
      <p>
        {notice ? "這次簽署的指紋，你的其他機器會在系統通知顯示同樣的字：" : "這次簽署的指紋："}
      </p>
      <p className="font-mono text-[13px] tracking-wide text-foreground/70">{words.join(" ")}</p>
    </>
  );
}

export type HeroNode =
  | { kind: "person"; label: string }
  | { kind: "machine" | "computer" | "passkey" | "account" | "chain"; label: string };

const heroIcon = {
  machine: Server,
  computer: Laptop,
  passkey: PasskeyIcon,
  account: UserRound,
  chain: KeyRound,
} as const;

/**
 * Who → what: two nodes and a quiet link carrying a short label (SSH, 分享, 加入). While a
 * signature is pending a dot travels the link; once done the link turns green; a removal
 * draws the link broken. Static under reduced motion.
 */
export function FlowHero({
  from,
  to,
  link,
  phase,
  severed = false,
}: {
  from: HeroNode;
  to: HeroNode;
  link: string;
  phase: StagePhase;
  severed?: boolean;
}) {
  const reduced = Boolean(useReducedMotion());
  return (
    <div aria-hidden className="flex w-full max-w-[22rem] items-start justify-center">
      <HeroFigure node={from} />
      <div className="relative mt-7 h-px flex-1">
        <span
          className={cn(
            "absolute inset-0 transition-colors duration-500",
            severed
              ? "bg-[repeating-linear-gradient(90deg,currentColor_0_6px,transparent_6px_12px)] text-destructive/40"
              : phase === "done"
                ? "bg-success"
                : "bg-foreground/15",
          )}
        />
        {phase === "waiting" && !reduced && (
          <>
            <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-primary/25" />
            {[0, 0.6, 1.2].map((delay) => (
              <m.span
                key={delay}
                className="absolute top-1/2 size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_0_4px] shadow-primary/15"
                initial={{ left: "0%", opacity: 0 }}
                animate={{ left: ["0%", "100%"], opacity: [0, 1, 1, 0] }}
                transition={{ duration: 1.8, repeat: Infinity, ease: "easeInOut", delay }}
              />
            ))}
          </>
        )}
        <span
          className={cn(
            "absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-background px-2.5 py-0.5 text-[12px] font-medium tracking-wide whitespace-nowrap ring-1",
            severed
              ? "text-destructive ring-destructive/25"
              : "text-foreground/75 ring-foreground/10",
          )}
        >
          {link}
        </span>
      </div>
      <HeroFigure node={to} />
    </div>
  );
}

function HeroFigure({ node }: { node: HeroNode }) {
  const Icon = node.kind === "person" ? null : heroIcon[node.kind];
  return (
    <figure className="grid w-28 shrink-0 justify-items-center gap-2">
      {Icon ? (
        <span className="grid size-14 place-items-center rounded-2xl bg-foreground/[0.06] text-foreground/80">
          <Icon className="size-6" strokeWidth={1.6} />
        </span>
      ) : (
        <InitialAvatar name={node.label} className="size-14 text-[20px]" />
      )}
      <figcaption
        className={cn(
          // Two lines that break between words (「iCloud 鑰匙圈」), never 「Apple 密碼（i…」.
          "line-clamp-2 max-w-full text-center text-[13px] leading-snug text-balance text-muted-foreground [word-break:keep-all]",
          node.kind === "machine" && "font-mono",
        )}
      >
        {node.label}
      </figcaption>
    </figure>
  );
}

/**
 * The waiting prompt: a fingerprint inside two rings that breathe outwards, clearly visible on
 * the light background; still under reduced motion.
 */
function PasskeyRing({ reduced, icon }: { reduced: boolean; icon?: ReactNode }) {
  return (
    <span aria-hidden className="relative mb-1 grid size-20 place-items-center">
      {!reduced &&
        [0, 0.8].map((delay) => (
          <m.span
            key={delay}
            className="absolute inset-0 rounded-full border-2 border-primary/50 bg-primary/10"
            initial={{ scale: 0.85, opacity: 0 }}
            animate={{ scale: [0.85, 1.55], opacity: [0.9, 0] }}
            transition={{ duration: 1.6, repeat: Infinity, ease: "easeOut", delay }}
          />
        ))}
      <m.span
        className="relative grid size-16 place-items-center rounded-full bg-primary text-primary-foreground shadow-[0_6px_24px_-8px] shadow-primary/60"
        animate={reduced ? undefined : { scale: [1, 1.05, 1] }}
        transition={{ duration: 1.6, repeat: Infinity, ease: "easeInOut" }}
      >
        {icon ?? <PasskeyIcon className="size-8" strokeWidth={1.7} />}
      </m.span>
    </span>
  );
}

/**
 * The ending mark. good: the seal with its check drawn once (springing in is the parent's job);
 * pending: the same seal with a slowly turning arc, which draws the check in place when the
 * machine reports; quiet and stop endings stay still. Transform and stroke only.
 */
function Seal({
  reduced,
  tone,
}: {
  reduced: boolean;
  tone: "good" | "pending" | "quiet" | "stop";
}) {
  if (tone === "quiet" || tone === "stop") {
    const Icon = tone === "stop" ? X : Minus;
    return (
      <span
        aria-hidden
        className="grid size-20 place-items-center rounded-full bg-foreground/[0.06] text-foreground/60"
      >
        <Icon className="size-8" strokeWidth={2} />
      </span>
    );
  }
  const pending = tone === "pending";
  return (
    <span aria-hidden className="relative grid size-20 place-items-center">
      <span
        className={cn(
          "absolute inset-0 rounded-full transition-colors duration-500",
          pending ? "bg-foreground/[0.06]" : "bg-success-soft",
        )}
      />
      {pending ? (
        reduced ? (
          <Clock className="relative size-8 text-muted-foreground" strokeWidth={2} />
        ) : (
          <m.svg
            viewBox="0 0 80 80"
            className="absolute inset-0 size-20 text-primary/70"
            fill="none"
            animate={{ rotate: 360 }}
            transition={{ duration: 1.4, repeat: Infinity, ease: "linear" }}
          >
            <circle
              cx="40"
              cy="40"
              r="38"
              stroke="currentColor"
              strokeWidth={3}
              strokeLinecap="round"
              strokeDasharray="60 180"
            />
          </m.svg>
        )
      ) : reduced ? (
        <Check className="relative size-9 text-success" strokeWidth={2.4} />
      ) : (
        <svg viewBox="0 0 24 24" className="relative size-9 text-success" fill="none">
          <m.path
            d="M5 12.5l4.5 4.5L19 7.5"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.4, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
          />
        </svg>
      )}
    </span>
  );
}
