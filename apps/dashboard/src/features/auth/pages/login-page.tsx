import { ArrowLeft, ArrowRight, Fingerprint, Loader2, Mail } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  ApiError,
  getOAuthProviders,
  startEmailLogin,
  startOAuth,
  verifyEmailLogin,
} from "@/api/client";
import type { Me, ProviderKey } from "@/api/contract";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { OtpInput } from "../components/otp-input";
import { SecondStep } from "../components/second-step";
import { conditionalPasskeyLogin, loginWithPasskey, passkeyError } from "../lib/passkeys";

const ease = [0.16, 1, 0.3, 1] as const;

/** Identity and code steps slide past each other in the direction of travel (±1). */
const slide = {
  enter: (direction: number) => ({ opacity: 0, x: 16 * direction }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: -16 * direction }),
};

/** The lab's identity only: mark, wordmark and affiliation; no slogans. Static by design. */
function BrandPanel() {
  return (
    <aside
      aria-hidden
      className="relative isolate flex min-h-52 flex-col justify-between gap-8 overflow-hidden bg-primary p-6 text-primary-foreground sm:p-10 lg:min-h-0 xl:p-14"
    >
      {/* Graph-paper dots and the logo's ring, enlarged. */}
      <span className="absolute -inset-6 -z-10 bg-[radial-gradient(circle,rgb(255_255_255/0.14)_1px,transparent_1.4px)] bg-size-[24px_24px] mask-[radial-gradient(120%_90%_at_85%_10%,#000_20%,transparent_75%)]" />
      <span className="absolute -top-[18%] -right-[22%] -z-10 hidden aspect-square w-[min(78%,620px)] text-primary-foreground/20 lg:block">
        <svg viewBox="0 0 200 200" fill="none" className="size-full">
          <circle cx="100" cy="100" r="99" stroke="currentColor" strokeWidth="0.5" />
          <circle cx="100" cy="100" r="72" stroke="currentColor" strokeWidth="0.35" />
        </svg>
        <span className="absolute top-[70%] left-[4.2%] size-2.5 rounded-full bg-marker shadow-[0_0_0_6px_rgb(205_240_79/0.14)]" />
      </span>

      <span className="relative grid size-11 place-items-center rounded-full border-[2px] border-current">
        <span className="text-[22px] leading-none font-extrabold">H</span>
        <span className="absolute -right-0.5 bottom-px size-2.5 rounded-full bg-marker" />
      </span>

      <div>
        <p className="mb-4 flex items-center gap-3 font-mono text-[11px] tracking-[0.12em] text-primary-foreground/60">
          <span className="h-[1.5px] w-7 bg-marker" />
          國立成功大學 / 敏求智慧運算學院
        </p>
        <p className="text-[64px] leading-[0.8] font-extrabold tracking-[-0.04em] sm:text-[88px] xl:text-[128px]">
          HSU<span className="text-marker">LAB.</span>
        </p>
        <p className="mt-4 text-sm text-primary-foreground/70">單一入口</p>
      </div>
    </aside>
  );
}

/**
 * Sign in with a Passkey, GitHub / Discord, or an 8-digit code sent by email; accounts with
 * an authenticator then enter its code (except after a Passkey).
 */
export function LoginPage({
  onAuthenticated,
  continuing,
  initialError,
  needsSecondStep = false,
}: {
  onAuthenticated: (me: Me) => void;
  /** An app is waiting for this sign-in (a validated returnTo is present). */
  continuing: boolean;
  /** Why the last GitHub / Discord round trip did not sign in. */
  initialError?: string | undefined;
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
    initialError ? { text: initialError, error: true } : null,
  );
  const [providers, setProviders] = useState<ProviderKey[]>([]);
  const [leaving, setLeaving] = useState<ProviderKey | null>(null);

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
      const returnTo = new URLSearchParams(window.location.search).get("returnTo") ?? undefined;
      window.location.assign(await startOAuth(provider, "login", returnTo));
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
        await startEmailLogin(identity.trim());
        setStep("code");
      } else {
        const result = await verifyEmailLogin(identity.trim(), code);
        if (result === "mfa") setStep("mfa");
        else onAuthenticated(result);
      }
    } catch (error) {
      setMessage({
        error: true,
        text:
          error instanceof ApiError && error.status === 401
            ? "驗證碼無效或已過期，請重新確認。"
            : errorMessage(error, "登入暫時無法完成，請稍後再試。"),
      });
    } finally {
      setBusy(null);
    }
  }

  // Passkey autofill on the identity field, re-armed before each challenge expires.
  // Only one WebAuthn request may be open, so the Passkey button aborts it first.
  const autofill = useRef<AbortController | null>(null);
  const authenticated = useRef(onAuthenticated);
  useEffect(() => {
    authenticated.current = onAuthenticated;
  });
  const [autofillRound, setAutofillRound] = useState(0);
  useEffect(() => {
    if (step !== "identity") return;
    const controller = new AbortController();
    autofill.current = controller;
    const rearm = window.setTimeout(() => {
      controller.abort();
      setAutofillRound((round) => round + 1);
    }, 100_000);
    // A tick later, so a mount that is immediately undone (React dev mode) sends nothing.
    const start = window.setTimeout(() => {
      conditionalPasskeyLogin(controller.signal)
        .then((me) => {
          if (me) authenticated.current(me);
        })
        .catch((error: unknown) => {
          if (!controller.signal.aborted) setMessage({ error: true, text: passkeyError(error) });
        });
    });
    return () => {
      window.clearTimeout(start);
      window.clearTimeout(rearm);
      controller.abort();
    };
  }, [step, autofillRound]);

  async function passkeyLogin() {
    autofill.current?.abort();
    setBusy("passkey");
    setMessage(null);
    try {
      onAuthenticated(await loginWithPasskey());
    } catch (error) {
      setMessage({ error: true, text: passkeyError(error) });
    } finally {
      setBusy(null);
      setAutofillRound((round) => round + 1);
    }
  }

  async function resend() {
    setBusy("resend");
    try {
      await startEmailLogin(identity.trim());
      setMessage({ error: false, text: "已重新寄送；伺服器可能有冷卻時間。" });
    } catch (error) {
      setMessage({
        error: true,
        text: errorMessage(error, "目前無法重新寄送。"),
      });
    } finally {
      setBusy(null);
    }
  }

  const reduced = useReducedMotion() ?? false;
  const direction = step === "identity" ? -1 : 1;

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <BrandPanel />

      {/* One gentle fade on arrival; after that only state changes move. */}
      <motion.main
        initial={reduced ? false : { opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease }}
        className="flex overflow-hidden px-5 py-10 sm:px-10"
      >
        <div className="relative m-auto w-full max-w-[360px] max-lg:mt-0">
          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            <motion.div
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
                      <h1 className="text-[32px] leading-tight font-bold tracking-tight">登入</h1>
                      <p className="mt-2 text-sm text-muted-foreground">
                        {continuing ? "登入後會返回原本的應用。" : "登入你的 HsuLab 帳號。"}
                      </p>
                      <div>
                        <Button
                          type="button"
                          onClick={() => void passkeyLogin()}
                          disabled={busy !== null}
                          // Lime sweeps in as a background layer (no dark hairline at the rounded edge).
                          className="group mt-8 h-12 w-full justify-between rounded-full bg-[linear-gradient(var(--marker),var(--marker))] bg-size-[0%_100%] bg-left bg-no-repeat px-5 text-[15px] transition-[background-size,color,scale] duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] hover:bg-primary hover:bg-size-[100%_100%] hover:text-primary active:scale-[0.985]"
                        >
                          <span className="flex items-center gap-2.5">
                            {busy === "passkey" ? (
                              <Loader2 className="size-[18px] animate-spin" />
                            ) : (
                              <Fingerprint className="size-[18px]" />
                            )}
                            使用 Passkey
                          </span>
                          <span className="-mr-2.5 grid size-8 place-items-center rounded-full bg-primary-foreground/12 transition-[background-color,color,rotate] duration-300 group-hover:-rotate-45 group-hover:bg-primary group-hover:text-marker">
                            <ArrowRight className="size-4" />
                          </span>
                        </Button>
                      </div>
                      {providers.length > 0 && (
                        <div className="mt-3 grid auto-cols-fr grid-flow-col gap-3">
                          {providers.map((provider) => (
                            <Button
                              key={provider}
                              type="button"
                              variant="outline"
                              disabled={busy !== null || leaving !== null}
                              onClick={() => void providerLogin(provider)}
                              className="h-11 rounded-full bg-card transition-[background-color,border-color,scale] active:scale-[0.985]"
                            >
                              {leaving === provider ? (
                                <Loader2 className="animate-spin" />
                              ) : (
                                <ProviderIcon provider={provider} className="size-[18px]" />
                              )}
                              {providerLabel[provider]}
                            </Button>
                          ))}
                        </div>
                      )}
                      <div className="my-6 flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="h-px flex-1 bg-border" />或
                        <span className="h-px flex-1 bg-border" />
                      </div>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setStep("identity");
                          setCode("");
                          setMessage(null);
                        }}
                        className="group -ml-1 mb-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                      >
                        <ArrowLeft
                          className="size-4 transition-transform group-hover:-translate-x-0.5"
                          aria-hidden
                        />
                        返回
                      </button>
                      <h1 className="text-[28px] leading-tight font-bold tracking-tight">
                        輸入驗證碼
                      </h1>
                      <p className="mt-1.5 text-sm text-muted-foreground">
                        若 <span className="text-foreground">{identity}</span>{" "}
                        可使用電子郵件登入，驗證碼已寄出。
                      </p>
                    </>
                  )}

                  <form onSubmit={submit} className={cn("grid gap-4", step === "code" && "mt-7")}>
                    {step === "identity" ? (
                      <div className="grid gap-2">
                        <Label htmlFor="login-identity">帳號或電子郵件</Label>
                        <div className="relative">
                          <Mail
                            aria-hidden
                            className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
                          />
                          <Input
                            id="login-identity"
                            required
                            minLength={2}
                            maxLength={254}
                            value={identity}
                            onChange={(event) => setIdentity(event.target.value)}
                            autoComplete="username webauthn"
                            className="h-12 rounded-full bg-card pl-11 transition-[border-color,box-shadow]"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid gap-1.5">
                        <Label htmlFor="login-code" className="sr-only">
                          8 位數驗證碼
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
                        <motion.p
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
                        </motion.p>
                      )}
                    </AnimatePresence>

                    <Button
                      type="submit"
                      variant={step === "identity" ? "outline" : "default"}
                      disabled={busy !== null || (step === "code" && code.length < 8)}
                      className="group h-12 w-full rounded-full text-[15px] transition-[background-color,border-color,scale] active:scale-[0.985]"
                    >
                      {busy === "submit" && <Loader2 className="animate-spin" />}
                      {step === "identity" ? "寄送驗證碼" : "登入"}
                      {busy !== "submit" && (
                        <ArrowRight className="-ml-1 transition-transform duration-300 group-hover:translate-x-0.5" />
                      )}
                    </Button>
                  </form>

                  {step === "code" && (
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void resend()}
                      className="mt-4 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
                    >
                      {busy === "resend" ? "寄送中…" : "重新寄送"}
                    </button>
                  )}
                </>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </motion.main>
    </div>
  );
}
