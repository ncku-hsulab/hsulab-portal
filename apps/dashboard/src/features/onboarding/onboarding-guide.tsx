import { Check, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useCallback, useEffect, useState } from "react";
import { getIdentities, getMfaStatus, getOAuthProviders, getPasskeys } from "@/api/client";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { BrandMark } from "@/app/components/brand-mark";
import { Button } from "@/components/ui/button";
import { getMyNas } from "@/features/nas/client";
import { useResource } from "@/hooks/use-resource";
import { cn } from "@/lib/utils";
import { getOnboarding, onboardingKey, saveOnboarding } from "./client";
import {
  guideSteps,
  nextScreen,
  previousScreen,
  screenOrder,
  stepIndex,
  stepStatus,
  type GuideFacts,
  type GuideScreen,
  type GuideStep,
  type StepStatus,
} from "./model";
import { AuthenticatorStep, LinkedStep, NasStep, PasskeyStep, RoutesStep, SsoStep } from "./steps";

const ease = [0.22, 1, 0.36, 1] as const;
const value = <T,>(resource: { status: string; value?: T }) =>
  resource.status === "ready" ? resource.value : undefined;

/** The same reads the security and NAS pages use, so their state and cache are shared. */
function useGuideData() {
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [mfa] = useResource(getMfaStatus, ["account", "mfa"]);
  const [identities] = useResource(getIdentities, ["account", "identities"]);
  const [providers] = useResource(getOAuthProviders, ["oauth-providers"]);
  const [nas] = useResource(getMyNas, ["nas", "me"]);
  const [onboarding] = useResource(getOnboarding, onboardingKey);
  const data = {
    passkeys: value(passkeys),
    mfa: value(mfa),
    identities: value(identities),
    providers: value(providers),
    nas: value(nas),
    onboarding: value(onboarding),
  };
  const facts: GuideFacts = {
    passkeys: data.passkeys?.length,
    mfa: data.mfa,
    providers: data.providers,
    linked: data.identities?.map((item) => item.provider),
    nas: data.nas && { configured: data.nas.configured, status: data.nas.account?.status ?? null },
  };
  return { ...data, facts };
}

function Progress({
  screen,
  statuses,
  seen,
  locked,
  onSelect,
}: {
  screen: GuideStep;
  statuses: Record<GuideStep, StepStatus>;
  seen: Set<GuideStep>;
  locked: boolean;
  onSelect: (step: GuideStep) => void;
}) {
  const reduced = useReducedMotion();
  const current = stepIndex(screen);
  return (
    <nav aria-label="導覽步驟" className="min-w-0 flex-1">
      <p className="mb-2 text-[12px] font-medium text-muted-foreground tabular-nums sm:hidden">
        {current + 1} / {guideSteps.length} · {guideSteps[current]!.label}
      </p>
      <ol className="flex gap-1.5 sm:gap-2">
        {guideSteps.map((step, index) => {
          const status = statuses[step.key];
          const finished = status === "done" || (status === "info" && seen.has(step.key));
          const active = step.key === screen;
          return (
            <li key={step.key} className="min-w-0 flex-1">
              <button
                type="button"
                disabled={locked}
                onClick={() => onSelect(step.key)}
                aria-current={active ? "step" : undefined}
                aria-label={`${index + 1}. ${step.label}${finished ? "，已完成" : ""}`}
                className="group block w-full rounded-md py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
              >
                <span className="relative block h-1 overflow-hidden rounded-full bg-muted">
                  <motion.span
                    className={cn(
                      "absolute inset-y-0 left-0 rounded-full",
                      active ? "bg-primary" : "bg-success",
                    )}
                    initial={false}
                    animate={{ width: active || finished ? "100%" : "0%" }}
                    transition={reduced ? { duration: 0 } : { duration: 0.45, ease }}
                  />
                </span>
                <span
                  className={cn(
                    "mt-2 hidden items-center gap-1 truncate text-[12px] sm:flex",
                    active ? "font-semibold text-foreground" : "text-muted-foreground",
                  )}
                >
                  {finished && !active && <Check className="size-3 text-success" aria-hidden />}
                  {step.label}
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function Welcome({
  me,
  headingRef,
  onStart,
  onLater,
}: {
  me: Me;
  headingRef: React.Ref<HTMLHeadingElement>;
  onStart: () => void;
  onLater: () => void;
}) {
  const reduced = useReducedMotion();
  const rise = (delay: number) =>
    reduced
      ? {}
      : {
          initial: { opacity: 0, y: 14 },
          animate: { opacity: 1, y: 0 },
          transition: { duration: 0.6, ease, delay },
        };
  return (
    <div className="flex min-h-full flex-col items-center justify-center py-10 text-center">
      <motion.div
        {...(reduced
          ? {}
          : {
              initial: { opacity: 0, scale: 0.6, rotate: -12 },
              animate: { opacity: 1, scale: 1, rotate: 0 },
              transition: { type: "spring", stiffness: 180, damping: 16, delay: 0.1 },
            })}
      >
        <BrandMark className="size-20 sm:size-24" />
      </motion.div>
      <motion.h2
        ref={headingRef}
        tabIndex={-1}
        className="mt-8 text-[30px] font-semibold tracking-tight text-balance outline-none sm:text-[40px]"
        {...rise(0.35)}
      >
        歡迎，{me.displayName}
      </motion.h2>
      <motion.p
        className="mt-3 max-w-md text-[15px] leading-7 text-pretty text-muted-foreground"
        {...rise(0.5)}
      >
        幾個步驟，設定好登入方式與實驗室服務。每一步都可以先略過。
      </motion.p>
      <motion.ol
        aria-label="導覽步驟"
        className="mt-8 flex max-w-lg flex-wrap justify-center gap-2"
        {...rise(0.65)}
      >
        {guideSteps.map((step, index) => (
          <li
            key={step.key}
            className="rounded-full bg-muted px-3 py-1.5 text-[13px] text-muted-foreground"
          >
            <span className="mr-1.5 font-mono text-[11px] tabular-nums">{index + 1}</span>
            {step.label}
          </li>
        ))}
      </motion.ol>
      <motion.div className="mt-10 flex flex-col items-center gap-2" {...rise(0.8)}>
        <Button size="lg" className="h-12 rounded-full px-10 text-[15px]" onClick={onStart}>
          開始
        </Button>
        <Button variant="ghost" className="rounded-full text-muted-foreground" onClick={onLater}>
          之後再說
        </Button>
      </motion.div>
    </div>
  );
}

function Finish({
  statuses,
  seen,
  headingRef,
  onOpen,
  onDone,
}: {
  statuses: Record<GuideStep, StepStatus>;
  seen: Set<GuideStep>;
  headingRef: React.Ref<HTMLHeadingElement>;
  onOpen: (step: GuideStep) => void;
  onDone: () => void;
}) {
  const reduced = useReducedMotion();
  return (
    <div className="flex min-h-full flex-col items-center justify-center py-10 text-center">
      <motion.span
        className="grid size-20 place-items-center rounded-full bg-success text-primary-foreground"
        {...(reduced
          ? {}
          : {
              initial: { scale: 0.4, opacity: 0 },
              animate: { scale: 1, opacity: 1 },
              transition: { type: "spring", stiffness: 260, damping: 18 },
            })}
      >
        <svg viewBox="0 0 24 24" className="size-10" aria-hidden>
          <motion.path
            d="M5 12.5l4.5 4.5L19 7.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2.4}
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.5, ease, delay: 0.25 }}
          />
        </svg>
      </motion.span>
      <h2
        ref={headingRef}
        tabIndex={-1}
        className="mt-7 text-[30px] font-semibold tracking-tight outline-none sm:text-[36px]"
      >
        設定完成
      </h2>
      <p className="mt-2 text-[15px] text-muted-foreground">之後可以從帳號選單重新開啟導覽。</p>
      <ul className="mt-8 grid w-full max-w-sm gap-0.5 text-left">
        {guideSteps.map((step, index) => {
          const status = statuses[step.key];
          const finished = status === "done" || (status === "info" && seen.has(step.key));
          return (
            <motion.li
              key={step.key}
              {...(reduced
                ? {}
                : {
                    initial: { opacity: 0, x: -10 },
                    animate: { opacity: 1, x: 0 },
                    transition: { duration: 0.35, ease, delay: 0.45 + index * 0.06 },
                  })}
            >
              <button
                type="button"
                onClick={() => onOpen(step.key)}
                className="flex h-11 w-full items-center gap-3 rounded-full px-4 text-left text-[15px] hover:bg-muted"
              >
                {finished ? (
                  <Check className="size-4 text-success" aria-hidden />
                ) : (
                  <span className="size-4 rounded-full border-2 border-muted-foreground/40" />
                )}
                <span className="flex-1">{step.label}</span>
                <span className="text-[13px] text-muted-foreground">
                  {finished ? "完成" : status === "unavailable" ? "尚未開放" : "略過"}
                </span>
              </button>
            </motion.li>
          );
        })}
      </ul>
      <Button size="lg" className="mt-10 h-12 rounded-full px-10 text-[15px]" onClick={onDone}>
        開始使用
      </Button>
    </div>
  );
}

/**
 * The first-sign-in guide: a welcome, one screen per step with its real action, and a finish
 * screen. Full screen on phones, a large centered dialog on wide screens.
 */
export function OnboardingGuide({
  me,
  start,
  goTo,
  onClose,
}: {
  me: Me;
  /** Where to open; null when closed. */
  start: GuideScreen | null;
  goTo: (path: RoutePath) => void;
  /** Closed on the given screen. */
  onClose: (screen: GuideScreen) => void;
}) {
  // Closing goes through the guide itself (Escape included), so it can record a dismissal.
  return (
    <DialogPrimitive.Root open={start !== null}>
      {start !== null && <GuideContent me={me} start={start} goTo={goTo} onClose={onClose} />}
    </DialogPrimitive.Root>
  );
}

function GuideContent({
  me,
  start,
  goTo,
  onClose,
}: {
  me: Me;
  start: GuideScreen;
  goTo: (path: RoutePath) => void;
  onClose: (screen: GuideScreen) => void;
}) {
  const reduced = useReducedMotion();
  const data = useGuideData();
  const admin = me.roles.includes("admin");
  const [screen, setScreen] = useState<GuideScreen>(start);
  const [direction, setDirection] = useState(1);
  const [seen, setSeen] = useState<Set<GuideStep>>(() => new Set());
  const [locked, setLocked] = useState(false);
  // Each new screen is announced by moving focus to its heading as it appears.
  const heading = useCallback((node: HTMLHeadingElement | null) => {
    node?.focus({ preventScroll: true });
  }, []);
  const statuses = Object.fromEntries(
    guideSteps.map((step) => [step.key, stepStatus(step.key, data.facts)]),
  ) as Record<GuideStep, StepStatus>;
  const saved = data.onboarding;

  // Reaching the end counts as finished, even if the dialog is then closed another way.
  useEffect(() => {
    if (screen === "finish" && saved && saved.outcome !== "completed")
      void saveOnboarding(saved.version, "completed").catch(() => undefined);
  }, [screen, saved]);

  function show(next: GuideScreen) {
    if (locked || next === screen) return;
    setDirection(screenOrder(next) >= screenOrder(screen) ? 1 : -1);
    if (screen !== "welcome" && screen !== "finish") setSeen((old) => new Set(old).add(screen));
    setScreen(next);
  }
  /** Closing before the end: remember that it was closed, so it does not open by itself. */
  function close() {
    if (screen !== "finish" && saved && saved.outcome === null)
      void saveOnboarding(saved.version, "dismissed").catch(() => undefined);
    onClose(screen);
  }
  /** Following a link to a full page also closes it; the account menu reopens it here. */
  function leaveTo(path: RoutePath) {
    close();
    goTo(path);
  }

  const step = screen !== "welcome" && screen !== "finish" ? screen : null;
  const status = step ? statuses[step] : null;
  const last = step === guideSteps[guideSteps.length - 1]!.key;

  let body: React.ReactNode;
  if (screen === "welcome")
    body = (
      <Welcome
        me={me}
        headingRef={heading}
        onStart={() => show(nextScreen("welcome"))}
        onLater={close}
      />
    );
  else if (screen === "finish")
    body = (
      <Finish
        statuses={statuses}
        seen={seen}
        headingRef={heading}
        onOpen={show}
        onDone={() => onClose("finish")}
      />
    );
  else if (screen === "passkey")
    body = <PasskeyStep passkeys={data.passkeys} goTo={leaveTo} headingRef={heading} />;
  else if (screen === "authenticator")
    body = (
      <AuthenticatorStep mfa={data.mfa} goTo={leaveTo} headingRef={heading} onLock={setLocked} />
    );
  else if (screen === "linked")
    body = (
      <LinkedStep
        providers={data.providers}
        linked={data.identities}
        github={data.onboarding?.github}
        done={statuses.linked === "done"}
        headingRef={heading}
      />
    );
  else if (screen === "nas") body = <NasStep nas={data.nas} goTo={leaveTo} headingRef={heading} />;
  else if (screen === "sso") body = <SsoStep admin={admin} goTo={leaveTo} headingRef={heading} />;
  else
    body = (
      <RoutesStep
        admin={admin}
        suffix={data.onboarding?.appRouteSuffix}
        goTo={leaveTo}
        headingRef={heading}
      />
    );

  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 hidden bg-foreground/30 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none sm:block" />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        onOpenAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          if (!locked) close();
        }}
        onInteractOutside={(event) => event.preventDefault()}
        className="fixed inset-0 z-50 flex flex-col overflow-hidden bg-background outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-[0.98] motion-reduce:animate-none sm:inset-auto sm:top-1/2 sm:left-1/2 sm:h-[min(760px,calc(100dvh-4rem))] sm:w-[min(880px,calc(100vw-4rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-[32px] sm:shadow-float"
      >
        <DialogPrimitive.Title className="sr-only">新手導覽</DialogPrimitive.Title>
        <div className="flex shrink-0 items-start gap-4 px-5 pt-[max(1rem,env(safe-area-inset-top))] sm:px-10 sm:pt-8">
          {step ? (
            <Progress
              screen={step}
              statuses={statuses}
              seen={seen}
              locked={locked}
              onSelect={show}
            />
          ) : (
            <span className="flex-1" />
          )}
          <Button
            variant="ghost"
            size="icon"
            className="-mt-1 -mr-2 shrink-0 rounded-full"
            disabled={locked}
            onClick={close}
            aria-label="關閉導覽"
          >
            <X className="size-5" />
          </Button>
        </div>
        <div className="relative min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain">
          <AnimatePresence mode="wait" initial={false} custom={direction}>
            <motion.div
              key={screen}
              custom={direction}
              initial={reduced ? { opacity: 0 } : { opacity: 0, x: 48 * direction }}
              animate={{ opacity: 1, x: 0 }}
              exit={
                reduced
                  ? { opacity: 0, transition: { duration: 0.1 } }
                  : { opacity: 0, x: -32 * direction, transition: { duration: 0.16, ease } }
              }
              transition={reduced ? { duration: 0.12 } : { duration: 0.42, ease }}
              className={cn(
                "mx-auto min-h-full w-full max-w-xl px-5 sm:px-10",
                step && "pt-8 pb-6 sm:pt-12",
              )}
            >
              {body}
            </motion.div>
          </AnimatePresence>
        </div>
        {step && (
          <div className="flex shrink-0 items-center gap-2 px-5 pt-3 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:px-10 sm:pb-8">
            <Button
              variant="ghost"
              className="rounded-full"
              disabled={locked}
              onClick={() => show(previousScreen(screen))}
            >
              上一步
            </Button>
            <Button
              size="lg"
              variant={status === "todo" ? "ghost" : "default"}
              className={cn(
                "ml-auto rounded-full px-7",
                status === "todo" && "text-muted-foreground",
              )}
              disabled={locked}
              onClick={() => show(nextScreen(screen))}
            >
              {status === "todo" ? "略過" : last ? "完成" : "下一步"}
            </Button>
          </div>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
