import { PasskeyIcon } from "@/components/passkey-icon";
import { ArrowLeft, ArrowRight, Loader2, Mail } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  getMe,
  getOAuthProviders,
  retryAfterOf,
  startEmailLogin,
  startOAuth,
  verifyEmailLogin,
} from "@/api/client";
import type { Me, ProviderKey } from "@/api/contract";
import { providerLabel } from "@/components/provider-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { CHALLENGE_FAILED, HumanCheckDialog, useHumanCheck, waitText } from "../human-check";
import { cn } from "@/lib/utils";
import { BrandMark } from "@/app/components/brand-mark";
import { AutoHeight } from "../components/auto-height";
import { LoginBackdrop } from "../components/login-backdrop";
import { OtpInput } from "../components/otp-input";
import { ProviderButtons, SendCodeButton } from "../components/login-actions";
import { SignInCeremony } from "../components/sign-in-ceremony";
import {
  mailCodeInstead,
  startSignIn,
  waitForApproval,
  type RequestState,
  type Started,
} from "../device-approval/api";
import { SecondStep } from "../components/second-step";
import {
  DestinationLine,
  leavingFor,
  useSignInDestination,
} from "../components/sign-in-destination";
import { useChallengeCache } from "../lib/passkey-challenge";
import { BLOCKED_TEXT, useProviderHop, WAITING_TEXT } from "../lib/use-provider-hop";
import {
  conditionalPasskeyLogin,
  getBoundLoginOptions,
  loginWithPasskey,
  passkeyError,
  PRESS_AGAIN,
  refusedWithoutSheet,
} from "../lib/passkeys";

const ease = [0.16, 1, 0.3, 1] as const;

/** Identity and code steps slide past each other in the direction of travel (±1). */
const slide = {
  enter: (direction: number) => ({ opacity: 0, x: 16 * direction }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: -16 * direction }),
};

/** A refused sign-in step, in words: the security check, or how long to wait. */
function failure(error: unknown, fallback: string): string {
  if (error instanceof ApiError && error.code === "challenge_required") return CHALLENGE_FAILED;
  const wait = retryAfterOf(error);
  if (wait !== null) return `嘗試太多次，請 ${waitText(wait)}後再試。`;
  return errorMessage(error, fallback);
}

/**
 * Sign in with a Passkey, GitHub / Discord, or an 8-digit code sent by email; accounts with
 * an authenticator then enter its code (except after a Passkey).
 */
export function LoginPage({
  onAuthenticated: complete,
  returnTo,
  initialError,
  initialNotice,
  needsSecondStep = false,
}: {
  onAuthenticated: (me: Me) => void;
  /** The validated continuation of the app waiting for this sign-in, if any. */
  returnTo: string | null;
  /** Why the last GitHub / Discord round trip did not sign in. */
  initialError?: string | undefined;
  /** A short note, e.g. 已登出 after signing out here. */
  initialNotice?: string | undefined;
  /** Back from GitHub / Discord with an authenticator to enter next. */
  needsSecondStep?: boolean;
}) {
  const [identity, setIdentity] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"identity" | "code" | "mfa">(
    needsSecondStep ? "mfa" : "identity",
  );
  const [busy, setBusy] = useState<"passkey" | "submit" | "resend" | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(
    initialError
      ? { text: initialError, error: true }
      : initialNotice
        ? { text: initialNotice, error: false }
        : null,
  );
  const [providers, setProviders] = useState<ProviderKey[]>([]);
  const [sent, setSent] = useState(false);
  const human = useHumanCheck("sign_in");
  // 用其他裝置核准登入: every identity gets a request and a number (2026-12-06), so the screen
  // never says whether the account exists; the email code is always accepted on it too.
  const [pending, setPending] = useState<Started | null>(null);
  const [approval, setApproval] = useState<RequestState>("pending");
  const [mailed, setMailed] = useState(false);
  // Signed in: the ceremony greets the person, then the app continues.
  const [welcome, setWelcome] = useState<Me | null>(null);
  const onAuthenticated = (me: Me) => setWelcome(me);
  const [leaving, setLeaving] = useState<ProviderKey | null>(null);
  const destination = useSignInDestination(returnTo);
  const hop = useProviderHop();

  useEffect(() => {
    const controller = new AbortController();
    getOAuthProviders(controller.signal)
      .then((list) =>
        setProviders(list.filter((item) => item.configured).map((item) => item.provider)),
      )
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  async function providerLogin(provider: ProviderKey) {
    setLeaving(provider);
    setMessage(null);
    try {
      const requested = new URLSearchParams(window.location.search).get("returnTo") ?? undefined;
      const outcome = await hop((popup) => startOAuth(provider, "login", requested, popup), {
        onIdle: () => {
          setLeaving(null);
          setMessage(null);
        },
        onResult: (result) => {
          setLeaving(null);
          setMessage(null);
          if (result?.kind === "second-step") setStep("mfa");
          else if (result?.kind === "error") setMessage({ error: true, text: result.message });
          else if (result?.kind === "signed-in")
            void getMe()
              .then(onAuthenticated)
              .catch((error: unknown) =>
                setMessage({
                  error: true,
                  text: errorMessage(error, "登入暫時無法完成，請稍後再試。"),
                }),
              );
        },
      });
      if (outcome === "waiting") setMessage({ error: false, text: WAITING_TEXT });
      else if (outcome === "blocked") {
        setLeaving(null);
        setMessage({ error: true, text: BLOCKED_TEXT });
      }
    } catch (error) {
      setLeaving(null);
      setMessage({
        error: true,
        text: errorMessage(error, `暫時無法前往 ${providerLabel[provider]}，請稍後再試。`),
      });
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("submit");
    setMessage(null);
    try {
      if (step === "identity") {
        const headers = await human.headers();
        if (!headers) return; // 取消 in the check: stay here with the email kept.
        setPending(await startSignIn(identity.trim(), headers));
        setApproval("pending");
        setMailed(false);
        setSent(true);
        await new Promise((resolve) => window.setTimeout(resolve, reduced ? 0 : 200));
        setSent(false);
        setStep("code");
      } else {
        const result = await verifyEmailLogin(identity.trim(), code);
        if (result === "mfa") setStep("mfa");
        else onAuthenticated(result);
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === "challenge_required") human.forget();
      setMessage({
        error: true,
        text:
          error instanceof ApiError && error.status === 401
            ? "驗證碼無效或已過期，請重新確認。"
            : failure(error, "登入暫時無法完成，請稍後再試。"),
      });
    } finally {
      setBusy(null);
    }
  }

  // Passkey autofill on the identity field, only while that field has focus, re-armed before
  // each challenge expires. Only one WebAuthn request may be open: leaving the field (which
  // pressing the Passkey button does first) aborts it before the button's own request starts,
  // so the two never race. `settled` tracks when an aborted request has really finished.
  const autofill = useRef<{ controller: AbortController; settled: Promise<void> } | null>(null);
  const authenticated = useRef(onAuthenticated);
  useEffect(() => {
    authenticated.current = onAuthenticated;
  });
  const [autofillRound, setAutofillRound] = useState(0);
  const [identityFocused, setIdentityFocused] = useState(false);
  // While the button's own sheet is open nothing re-arms autofill; it resumes afterwards.
  const ceremonyOpen = useRef(false);
  // Its own ready challenge, so focusing the field registers the request immediately.
  const autofillChallenge = useChallengeCache(
    getBoundLoginOptions,
    step === "identity" && !welcome,
  );
  useEffect(() => {
    if (step !== "identity" || !identityFocused || ceremonyOpen.current) return;
    const controller = new AbortController();
    const rearm = window.setTimeout(() => {
      controller.abort();
      setAutofillRound((round) => round + 1);
    }, 100_000);
    const request = {
      controller,
      settled: conditionalPasskeyLogin(controller.signal, autofillChallenge.take())
        .then((me) => {
          if (me) authenticated.current(me);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setMessage({ error: true, text: passkeyError(error) });
        })
        .finally(() => {
          if (autofill.current === request) autofill.current = null;
          void autofillChallenge.prime();
        }),
    };
    autofill.current = request;
    return () => {
      window.clearTimeout(rearm);
      controller.abort();
    };
  }, [step, identityFocused, autofillRound, autofillChallenge]);

  /**
   * Moving to another control (the Passkey button, say) ends the autofill request right away,
   * not after the next render. The whole window losing focus does not: that is the system's
   * own Passkey sheet opening for the account picked from the list.
   */
  function leaveIdentity() {
    window.setTimeout(() => {
      if (!document.hasFocus()) return;
      autofill.current?.controller.abort();
      setIdentityFocused(false);
    });
  }

  // A challenge is kept ready so the click reaches navigator.credentials.get() without
  // awaiting the network: WebKit opens the sheet only within the click's user activation.
  const loginChallenge = useChallengeCache(getBoundLoginOptions, step === "identity" && !welcome);

  async function passkeyLogin() {
    // Everything up to loginWithPasskey() runs synchronously inside the click. The autofill
    // request is aborted but not awaited: WebKit queues the new request until the old one is
    // cancelled, whereas awaiting here would spend the user activation (WebKit bug 258642).
    const racing = autofill.current;
    racing?.controller.abort();
    ceremonyOpen.current = true;
    const startedAt = performance.now();
    const ceremony = loginWithPasskey(loginChallenge.take());
    setBusy("passkey");
    setMessage(null);
    try {
      onAuthenticated(await ceremony);
    } catch (error) {
      if (refusedWithoutSheet(error, performance.now() - startedAt)) {
        // Some WebKit versions never settle an aborted autofill request; wait a moment at most.
        if (racing)
          await Promise.race([
            racing.settled,
            new Promise((resolve) => window.setTimeout(resolve, 1_000)),
          ]);
        setMessage({ error: true, text: PRESS_AGAIN });
      } else setMessage({ error: true, text: passkeyError(error) });
    } finally {
      ceremonyOpen.current = false;
      setBusy(null);
      setAutofillRound((round) => round + 1);
      void loginChallenge.prime();
    }
  }

  async function resend() {
    setBusy("resend");
    try {
      // 改寄驗證碼 follows the start: the server skips the human check for it.
      if (pending) await mailCodeInstead(pending.requestId);
      else {
        const headers = await human.headers();
        if (!headers) return;
        await startEmailLogin(identity.trim(), headers);
      }
      setMessage({
        error: false,
        text: mailed ? "已重新寄送；伺服器可能有冷卻時間。" : "若帳號存在，驗證碼已寄出。",
      });
      setMailed(true);
    } catch (error) {
      if (error instanceof ApiError && error.code === "challenge_required") human.forget();
      setMessage({ error: true, text: failure(error, "目前無法重新寄送。") });
    } finally {
      setBusy(null);
    }
  }

  // While the number is on screen, wait for the other device; the server holds each call.
  const signedIn = useRef(onAuthenticated);
  useEffect(() => {
    signedIn.current = onAuthenticated;
  });
  useEffect(() => {
    // After 改寄驗證碼 the screen is the code's alone, for every identity alike.
    if (step !== "code" || !pending || approval !== "pending" || mailed) return;
    const controller = new AbortController();
    void (async () => {
      while (!controller.signal.aborted) {
        try {
          const answer = await waitForApproval(pending.requestId, controller.signal);
          if (answer.me) return signedIn.current(answer.me);
          if (answer.state !== "pending") return setApproval(answer.state);
        } catch {
          if (controller.signal.aborted) return;
          await new Promise((resolve) => window.setTimeout(resolve, 3_000));
        }
      }
    })();
    return () => controller.abort();
  }, [step, pending, approval, mailed]);

  const reduced = useReducedMotion() ?? false;
  const direction = step === "identity" ? -1 : 1;
  const verifying = busy === "passkey" || (busy === "submit" && step === "code");

  return (
    <div className="relative isolate flex min-h-dvh flex-col">
      <LoginBackdrop />
      <HumanCheckDialog {...human.dialog} />
      <SignInCeremony
        phase={welcome ? "welcome" : verifying ? "verifying" : null}
        name={welcome?.displayName}
        leaving={leavingFor(destination)}
        onDone={() => welcome && complete(welcome)}
      />
      {/* One gentle fade on arrival; after that only state changes move. */}
      <m.main
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease }}
        className="flex flex-1 overflow-x-clip px-5 py-10 sm:px-10"
      >
        {/* One centred column on the page itself; the controls carry their own surfaces. */}
        <div className="m-auto w-full max-w-[360px]">
          <AutoHeight step={step}>
            <AnimatePresence mode="popLayout" initial={false} custom={direction}>
              <m.div
                key={step}
                custom={direction}
                variants={reduced ? undefined : slide}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.28, ease }}
              >
                {step === "mfa" ? (
                  <SecondStep
                    onAuthenticated={onAuthenticated}
                    onRestart={(text) => {
                      setStep("identity");
                      setCode("");
                      setMessage(text ? { text, error: true } : null);
                    }}
                  />
                ) : (
                  <>
                    {step === "identity" ? (
                      <>
                        <BrandMark className="size-12" />
                        <h1 className="mt-6 text-[28px] leading-tight font-bold tracking-tight">
                          登入 HsuLab
                        </h1>
                        <DestinationLine destination={destination} />
                        <div>
                          <Button
                            type="button"
                            onClick={() => void passkeyLogin()}
                            disabled={busy !== null}
                            className="mt-8 h-12 w-full rounded-2xl text-[15px] transition-[background-color,scale] active:scale-[0.985]"
                          >
                            <PasskeyIcon className="size-[18px]" />
                            使用 Passkey 登入
                          </Button>
                        </div>
                        <p className="mt-8 mb-3 text-xs text-muted-foreground">
                          或用電子郵件收驗證碼
                        </p>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setStep("identity");
                            setCode("");
                            setMessage(null);
                            setPending(null);
                          }}
                          className="group -ml-1 mb-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                        >
                          <ArrowLeft
                            className="size-4 transition-transform group-hover:-translate-x-0.5"
                            aria-hidden
                          />
                          返回
                        </button>
                        <ApprovalWait
                          number={pending?.number ?? null}
                          state={approval}
                          mailed={mailed}
                          identity={identity}
                        />
                      </>
                    )}

                    <form onSubmit={submit} className={cn("grid gap-4", step === "code" && "mt-7")}>
                      {step === "identity" ? (
                        <div className="grid gap-2">
                          <Label htmlFor="login-identity" className="sr-only">
                            帳號或電子郵件
                          </Label>
                          <div className="relative">
                            <Mail
                              aria-hidden
                              className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
                            />
                            <Input
                              placeholder="帳號或電子郵件"
                              id="login-identity"
                              required
                              minLength={2}
                              maxLength={254}
                              value={identity}
                              onChange={(event) => setIdentity(event.target.value)}
                              onFocus={() => {
                                setIdentityFocused(true);
                                human.prepare();
                              }}
                              onBlur={leaveIdentity}
                              autoComplete="username webauthn"
                              className="h-12 rounded-2xl bg-card pr-32 pl-11 transition-[border-color,box-shadow]"
                            />
                            <SendCodeButton
                              state={sent ? "sent" : busy === "submit" ? "sending" : "idle"}
                              disabled={busy !== null || sent}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="grid gap-2">
                          <Label htmlFor="login-code" className="text-sm text-muted-foreground">
                            或輸入寄到信箱的驗證碼
                          </Label>
                          <OtpInput
                            id="login-code"
                            value={code}
                            onChange={setCode}
                            disabled={busy === "submit"}
                            invalid={message?.error}
                          />
                        </div>
                      )}

                      <AnimatePresence initial={false}>
                        {message && (
                          <m.p
                            key={message.text}
                            role={message.error ? "alert" : "status"}
                            initial={reduced ? false : { opacity: 0, height: 0 }}
                            animate={{ opacity: 1, height: "auto" }}
                            exit={reduced ? undefined : { opacity: 0, height: 0 }}
                            transition={{ duration: 0.25, ease }}
                            className={cn(
                              "overflow-hidden text-sm",
                              message.error ? "text-destructive" : "text-muted-foreground",
                            )}
                          >
                            {message.text}
                          </m.p>
                        )}
                      </AnimatePresence>

                      {step === "code" && (
                        <Button
                          type="submit"
                          disabled={busy !== null || code.length < 8}
                          className="group h-12 w-full rounded-2xl text-[15px] transition-[background-color,scale] active:scale-[0.985]"
                        >
                          {busy === "submit" && <Loader2 className="animate-spin" />}
                          登入
                          {busy !== "submit" && (
                            <ArrowRight className="-ml-1 transition-transform duration-300 group-hover:translate-x-0.5" />
                          )}
                        </Button>
                      )}
                    </form>

                    {step === "identity" && providers.length > 0 && (
                      <ProviderButtons
                        providers={providers}
                        leaving={leaving}
                        disabled={busy !== null || leaving !== null}
                        onChoose={(provider) => void providerLogin(provider)}
                      />
                    )}

                    {step === "code" && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void resend()}
                        className="mt-4 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
                      >
                        {busy === "resend" ? "寄送中…" : mailed ? "沒收到？重新寄送" : "改寄驗證碼"}
                      </button>
                    )}
                  </>
                )}
              </m.div>
            </AnimatePresence>
          </AutoHeight>
        </div>
      </m.main>
      <footer className="px-5 pb-6 text-center text-xs text-muted-foreground">
        HsuLab 單一入口 · 國立成功大學 敏求智慧運算學院
      </footer>
    </div>
  );
}

/**
 * The number to tap on another signed-in device, or what ended the request. The same for every
 * identity: an unknown account or one without devices also shows a number (2026-12-06).
 */
function ApprovalWait({
  number,
  state,
  mailed,
  identity,
}: {
  number: number | null;
  state: RequestState;
  mailed: boolean;
  identity: string;
}) {
  const reduced = useReducedMotion() ?? false;
  if (mailed)
    return (
      <div aria-live="polite">
        <h1 className="text-[28px] leading-tight font-bold tracking-tight">輸入驗證碼</h1>
        <p className="mt-1.5 text-sm text-muted-foreground">
          若 <span className="text-foreground">{identity}</span> 可使用電子郵件登入，驗證碼已寄出。
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          如果幾分鐘內沒收到，可能是嘗試太多次，請稍後再試。
        </p>
      </div>
    );
  const ended =
    state === "denied"
      ? "這次登入沒有被核准"
      : state === "mismatch"
        ? "數字不符，這次登入已取消"
        : state === "expired"
          ? "請求已逾時"
          : state === "cancelled"
            ? "請求已取消"
            : null;
  return (
    <div aria-live="polite">
      <h1 className="text-[28px] leading-tight font-bold tracking-tight">
        {ended ?? "到你的其他裝置上核准"}
      </h1>
      {ended ? (
        <p className="mt-1.5 text-sm text-muted-foreground">可以改用驗證碼登入。</p>
      ) : (
        <>
          <m.p
            initial={reduced ? false : { opacity: 0, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ type: "spring", stiffness: 420, damping: 28 }}
            className="mt-6 text-[64px] leading-none font-semibold tracking-tight tabular-nums"
            aria-label={number === null ? undefined : `數字 ${number}`}
          >
            {number ?? "··"}
          </m.p>
          <p className="mt-4 text-sm text-pretty text-muted-foreground">
            點選 {number ?? ""}，並用 Passkey 確認。沒收到通知時，請在已登入的裝置上打開 Portal。
          </p>
        </>
      )}
    </div>
  );
}
