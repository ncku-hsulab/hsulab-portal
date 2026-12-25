import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { AlertCircle, ChevronDown, KeyRound, Mail, Smartphone } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import {
  ApiError,
  getReauthStatus,
  startReauthEmail,
  verifyReauthEmail,
  verifyReauthMfa,
} from "@/api/client";
import type { ReauthResult, ReauthStatus } from "@/api/contract";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { Button } from "@ncku-hsulab/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@ncku-hsulab/ui/dialog";
import { Input } from "@ncku-hsulab/ui/input";
import { OtpInput } from "@/features/auth/components/otp-input";
import { useChallengeCache } from "@/features/auth/lib/passkey-challenge";
import {
  getBoundReauthOptions,
  passkeyError,
  PRESS_AGAIN,
  refusedWithoutSheet,
  reverifyWithPasskey,
} from "@/features/auth/lib/passkeys";
import { currentAuthWindowMode } from "@/lib/display-mode";
import { errorMessage, UserFacingError } from "@/lib/errors";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { ReauthLevel } from "./reauth-context";
import { clearProviderReturn, markProviderReturn } from "./provider-return";
import { useProviderReauth } from "./use-provider-reauth";
import { codeReady, reauthMethods, type ReauthMethod } from "./reauth-methods";
import { DelayedSpinner, PendingIndicator, useDelayedPending } from "@ncku-hsulab/ui/loading";

type Method = ReauthMethod;
type CodeMethod = Extract<ReauthMethod, "email" | "totp" | "recovery">;
const isCode = (method: Method): method is CodeMethod =>
  method === "email" || method === "totp" || method === "recovery";
type Step =
  | { name: "loading" }
  | { name: "ready"; status: ReauthStatus }
  | { name: "unavailable"; message: string };

/** Server refusals worded for this dialog; anything else falls back to the shared messages. */
const reauthErrors: Record<string, string> = {
  invalid_code: "驗證碼不正確或已過期，請再試一次或重新寄送。",
  invalid_mfa_code: "代碼不正確，請確認後再試一次。",
  mfa_not_enrolled: "這個帳號還沒有設定驗證器，請改用其他方式。",
  too_many_attempts: "錯誤次數過多，請 15 分鐘後再試，或改用其他方式。",
  rate_limited: "寄得太頻繁了，請稍等一分鐘再試。",
  delivery_failed: "驗證碼暫時寄不出去，請稍後再試或改用其他方式。",
};

const blankCodes: Record<CodeMethod, string> = { email: "", totp: "", recovery: "" };
const fieldId = (method: CodeMethod) => `reauth-${method}-code`;

/**
 * Proves it is still the signed-in account before a sensitive change, with any one of its
 * methods: a Passkey, a code sent to its own address, the authenticator or a recovery code.
 * The strongest method is the one primary action; the others open their code field in place.
 * At the "strong" level a code by email or a recovery code is not enough, so neither is offered.
 * Nothing here signs anyone in or out; on success the caller retries its action once.
 */
export function ReauthDialog({
  open,
  level = "recent",
  request = 0,
  resumes = false,
  userId,
  onDone,
}: {
  open: boolean;
  level?: ReauthLevel;
  /** Changes with every request, so one that follows while the dialog is open starts afresh. */
  request?: number;
  /** The page behind continues by itself after a GitHub / Discord round trip (the CLI's page). */
  resumes?: boolean;
  userId: string;
  onDone: (ok: boolean) => void;
}) {
  const [step, setStep] = useState<Step>({ name: "loading" });
  const [active, setActive] = useState<CodeMethod | null>(null);
  const [emailSent, setEmailSent] = useState(false);
  const [codes, setCodes] = useState(blankCodes);
  const [pending, setPending] = useState<Method | null>(null);
  const [error, setError] = useState<{ method: Method; text: string } | null>(null);
  const reduced = useReducedMotion();
  const providerReauth = useProviderReauth();
  const leavesPage = currentAuthWindowMode() === "window";
  // Which request a GitHub / Discord round trip belongs to; a cancelled one no longer counts.
  const round = useRef(0);

  // Back from the provider with the browser's Back button: the page is as it was left, still waiting.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setPending(null);
    };
    window.addEventListener("pageshow", restored);
    return () => window.removeEventListener("pageshow", restored);
  }, []);

  useEffect(() => {
    round.current += 1;
    if (!open) return;
    const controller = new AbortController();
    setStep({ name: "loading" });
    setActive(null);
    setEmailSent(false);
    setCodes(blankCodes);
    setPending(null);
    setError(null);
    getReauthStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        // Verified meanwhile (e.g. in another tab): nothing to ask.
        const recent = status.recentUntil && Date.parse(status.recentUntil) > Date.now() + 5_000;
        if (recent && (level === "recent" || status.strong)) return onDone(true);
        setStep({ name: "ready", status });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        if (failure instanceof ApiError && failure.status === 401) return onDone(false);
        setStep({
          name: "unavailable",
          message: errorMessage(failure, "暫時無法開始驗證，請稍後再試。"),
        });
      });
    return () => controller.abort();
    // onDone is a fresh closure each render; the dialog restarts only when it opens.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [open, request]);

  // Keyboard and screen-reader users land in the code field as soon as it opens.
  useEffect(() => {
    if (!active || (active === "email" && !emailSent)) return;
    const frame = requestAnimationFrame(() => document.getElementById(fieldId(active))?.focus());
    return () => cancelAnimationFrame(frame);
  }, [active, emailSent]);

  /** Only the account that asked may continue; another one cancels the original action. */
  function finish(result: ReauthResult) {
    if (result.userId !== userId) {
      toast.error("目前登入的帳號已變更，原本的操作已取消。");
      onDone(false);
      window.location.reload();
      return;
    }
    toast.success("已驗證，繼續剛才的操作。");
    onDone(true);
  }

  async function run(method: Method, task: () => Promise<void>, fallback: string) {
    if (pending) return;
    setPending(method);
    setError(null);
    try {
      await task();
    } catch (failure) {
      clearProviderReturn();
      // An ended session already returned the app to sign-in.
      if (failure instanceof ApiError && failure.status === 401) return onDone(false);
      const known = failure instanceof ApiError ? failure.code && reauthErrors[failure.code] : null;
      const text =
        known ?? (method === "passkey" ? passkeyError(failure) : errorMessage(failure, fallback));
      setError({ method, text });
    } finally {
      setPending(null);
    }
  }

  // Ready before the click, so get() runs inside it (WebKit needs the user activation).
  const passkeyChallenge = useChallengeCache(
    getBoundReauthOptions,
    open && step.name === "ready" && step.status.passkey,
  );

  function choose(method: Method) {
    if (pending) return;
    if (method === "passkey")
      return void run(
        "passkey",
        async () => {
          const startedAt = performance.now();
          try {
            // No await before this call: it must start within the click.
            finish(await reverifyWithPasskey(passkeyChallenge.take()));
          } catch (failure) {
            if (refusedWithoutSheet(failure, performance.now() - startedAt))
              throw new UserFacingError(PRESS_AGAIN);
            throw failure;
          } finally {
            void passkeyChallenge.prime();
          }
        },
        "",
      );
    if (!isCode(method))
      return void run(
        method,
        async () => {
          const { pathname, search } = window.location;
          if (leavesPage && !resumes) markProviderReturn();
          const started = round.current;
          await providerReauth(method, pathname + search);
          if (round.current !== started) return;
          toast.success("已驗證，繼續剛才的操作。");
          onDone(true);
        },
        "暫時無法連到登入服務，請稍後再試。",
      );
    setError(null);
    if (method === "email" && !emailSent)
      return void run(
        "email",
        async () => {
          await startReauthEmail();
          setEmailSent(true);
          setActive("email");
        },
        "驗證碼暫時無法寄出，請稍後再試。",
      );
    setActive((current) => (current === method ? null : method));
  }

  function submit(event: FormEvent<HTMLFormElement>, method: CodeMethod) {
    event.preventDefault();
    if (!codeReady(method, codes[method])) return;
    void run(
      method,
      async () =>
        finish(
          method === "email"
            ? await verifyReauthEmail(codes.email)
            : await verifyReauthMfa(
                method === "totp"
                  ? { totpCode: codes.totp }
                  : { recoveryCode: codes.recovery.trim() },
              ),
        ),
      "驗證沒有完成，請再試一次。",
    );
  }

  const status = step.name === "ready" ? step.status : null;
  const found = status ? reauthMethods(status, level) : null;
  const methods = found?.primary ? { primary: found.primary, others: found.others } : null;
  const busy = pending !== null;
  // Waiting on another page or window, which may never answer: it can always be cancelled.
  const held = busy && pending !== "github" && pending !== "discord";
  // While a method runs, the others take no press at once (run() and choose() check it); they
  // grey out only past 300 ms.
  const slow = useDelayedPending(busy);

  const label = (method: Method): string =>
    method === "passkey"
      ? "使用 Passkey 驗證"
      : method === "github" || method === "discord"
        ? `使用 ${providerLabel[method]} 驗證`
        : method === "email"
          ? emailSent
            ? `驗證碼已寄到 ${status?.email}`
            : `寄驗證碼到 ${status?.email}`
          : method === "totp"
            ? "驗證器 App 的代碼"
            : "復原碼";

  const panel = (method: Method) => {
    if (!isCode(method) || active !== method) return null;
    const value = codes[method];
    const set = (next: string) => {
      setCodes((current) => ({ ...current, [method]: next }));
      if (error?.method === method) setError(null);
    };
    const invalid = error?.method === method;
    return (
      <Reveal key={method} reduced={Boolean(reduced)}>
        <form
          onSubmit={(event) => submit(event, method)}
          className="grid grid-cols-1 gap-3 px-1 pt-2 pb-1"
          aria-label={label(method)}
        >
          {method === "recovery" ? (
            <Input
              id={fieldId(method)}
              value={value}
              onChange={(event) => set(event.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder="xxxx-xxxx"
              aria-label="復原碼"
              aria-invalid={invalid || undefined}
              disabled={slow}
              aria-disabled={busy || undefined}
              className="h-12 rounded-xl border-0 bg-card font-mono tracking-wider shadow-none"
            />
          ) : (
            <OtpInput
              id={fieldId(method)}
              length={method === "email" ? 8 : 6}
              value={value}
              onChange={set}
              disabled={slow}
              aria-disabled={busy || undefined}
              invalid={invalid}
            />
          )}
          {invalid && <ErrorLine text={error.text} />}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <Button
              type="submit"
              disabled={slow || !codeReady(method, value)}
              aria-busy={pending === method || undefined}
              className="h-11 flex-1 rounded-full sm:flex-none sm:px-6"
            >
              <DelayedSpinner pending={pending === method} />
              驗證並繼續
            </Button>
            {method === "email" && (
              <button
                type="button"
                disabled={slow}
                aria-disabled={busy || undefined}
                onClick={() =>
                  void run(
                    "email",
                    async () => {
                      await startReauthEmail();
                      set("");
                      toast.success("已重新寄出驗證碼。");
                    },
                    "驗證碼暫時無法寄出，請稍後再試。",
                  )
                }
                className="text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
              >
                重新寄送
              </button>
            )}
          </div>
        </form>
      </Reveal>
    );
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !held && onDone(false)}>
      <DialogContent
        surface="adaptive"
        showCloseButton={false}
        // A code being typed is not lost to a stray tap; close with Cancel or Esc.
        onInteractOutside={(event) => event.preventDefault()}
        // While the methods load, Cancel is the only control; start on the sheet itself so
        // Tab reaches the primary method first once it appears.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement | null)?.focus();
        }}
        className="gap-6 sm:max-w-[25rem]"
      >
        <DialogHeader className="gap-1.5 text-left">
          <DialogTitle className="text-[17px] leading-snug">確認是你本人</DialogTitle>
          <DialogDescription className="text-[15px] leading-relaxed">
            {found?.primary === null
              ? "這個帳號目前沒有可用的驗證方式，請聯絡管理員。"
              : leavesPage &&
                  !resumes &&
                  (methods?.primary === "github" || methods?.primary === "discord")
                ? "驗證後會回到這一頁，請再操作一次。"
                : level === "strong" && methods?.primary === "passkey"
                  ? "用這個帳號現有的 Passkey 驗證，在手機上的也可以。"
                  : "驗證後會繼續剛才的操作。"}
          </DialogDescription>
        </DialogHeader>

        {step.name === "loading" && (
          <div className="flex h-12 items-center">
            <PendingIndicator pending label="正在準備驗證方式" />
          </div>
        )}

        {step.name === "unavailable" && <ErrorLine text={step.message} />}

        {methods && (
          <div className="grid grid-cols-1 gap-5">
            <div className="grid grid-cols-1 gap-1">
              <Button
                className="h-12 w-full rounded-full text-[15px]"
                disabled={slow}
                aria-disabled={busy || undefined}
                aria-expanded={isCode(methods.primary) ? active === methods.primary : undefined}
                onClick={() => choose(methods.primary)}
              >
                <DelayedSpinner
                  pending={pending === methods.primary}
                  fallback={<MethodIcon method={methods.primary} />}
                />
                <span className="truncate">{label(methods.primary)}</span>
              </Button>
              {error?.method === methods.primary && active !== methods.primary && (
                <div className="px-1 pt-2">
                  <ErrorLine text={error.text} />
                </div>
              )}
              <AnimatePresence initial={false}>{panel(methods.primary)}</AnimatePresence>
            </div>

            {methods.others.length > 0 && (
              <div className="grid grid-cols-1 gap-1">
                <p className="px-1 pb-1 text-xs text-muted-foreground">或改用</p>
                {methods.others.map((method) => {
                  const open = active === method;
                  return (
                    <div key={method} className="min-w-0">
                      <button
                        type="button"
                        disabled={slow}
                        aria-disabled={busy || undefined}
                        aria-expanded={isCode(method) ? open : undefined}
                        aria-controls={open && isCode(method) ? fieldId(method) : undefined}
                        onClick={() => choose(method)}
                        className={cn(
                          "flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-[15px] transition-colors hover:bg-muted focus-visible:bg-muted disabled:opacity-60",
                          open && "bg-muted",
                        )}
                      >
                        <span className="grid size-5 place-items-center text-muted-foreground">
                          <DelayedSpinner
                            pending={pending === method}
                            fallback={<MethodIcon method={method} />}
                            className="size-4"
                          />
                        </span>
                        <span className="min-w-0 flex-1 truncate">{label(method)}</span>
                        {isCode(method) && (
                          <ChevronDown
                            aria-hidden
                            className={cn(
                              "size-4 text-muted-foreground transition-transform duration-200",
                              open && "rotate-180",
                            )}
                          />
                        )}
                      </button>
                      {!open && error?.method === method && (
                        <div className="px-3 pt-1 pb-2">
                          <ErrorLine text={error.text} />
                        </div>
                      )}
                      <AnimatePresence initial={false}>{panel(method)}</AnimatePresence>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {level === "strong" && methods && (
          <p className="px-1 text-[13px] leading-relaxed text-muted-foreground">
            手邊沒有？請管理員重設你的登入方式，再用 Email 登入新增。
          </p>
        )}

        {level === "strong" && methods && (
          <p className="px-1 text-[13px] leading-relaxed text-muted-foreground">
            手邊沒有？先到「帳號安全 › Passkey」新增一把。
          </p>
        )}

        <Button
          variant="ghost"
          className="h-11 rounded-full text-muted-foreground hover:text-foreground"
          disabled={slow && held}
          aria-disabled={held || undefined}
          onClick={() => !held && onDone(false)}
        >
          取消
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function MethodIcon({ method }: { method: Method }) {
  if (method === "github" || method === "discord") return <ProviderIcon provider={method} />;
  const Icon =
    method === "passkey"
      ? PasskeyIcon
      : method === "email"
        ? Mail
        : method === "totp"
          ? Smartphone
          : KeyRound;
  return <Icon className="size-4" aria-hidden />;
}

function ErrorLine({ text }: { text: string }) {
  return (
    <p role="alert" className="flex items-start gap-1.5 text-sm leading-relaxed text-destructive">
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

/** Opens a method's code field in place; height only animates when motion is allowed. */
function Reveal({ reduced, children }: { reduced: boolean; children: ReactNode }) {
  return (
    <m.div
      initial={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
      animate={reduced ? { opacity: 1 } : { height: "auto", opacity: 1 }}
      exit={reduced ? { opacity: 0 } : { height: 0, opacity: 0 }}
      transition={{ duration: reduced ? 0.12 : 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="overflow-hidden"
    >
      {children}
    </m.div>
  );
}
