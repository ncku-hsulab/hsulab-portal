import { ArrowLeft, ArrowRight, Fingerprint, KeyRound, Loader2, Mail } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useState, type FormEvent } from "react";
import { ApiError, startEmailLogin, verifyEmailLogin } from "@/api/client";
import type { Me } from "@/api/contract";
import { BrandMark } from "@/app/components/brand-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { OtpInput } from "../components/otp-input";
import { loginWithPasskey, passkeyError } from "../lib/passkeys";

type Step = "identity" | "code";

/**
 * Sign-in: a Passkey, or an emailed 8-digit code. When an app sent the visitor here, the
 * page says so; after signing in the portal offers the way back.
 */
export function LoginPage({
  onAuthenticated,
  continuing,
}: {
  onAuthenticated: (me: Me) => void;
  /** An app is waiting for this sign-in (a validated returnTo is present). */
  continuing: boolean;
}) {
  const reduced = useReducedMotion();
  const [identity, setIdentity] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<Step>("identity");
  const [busy, setBusy] = useState<"passkey" | "submit" | "resend" | null>(null);
  const [message, setMessage] = useState<{ text: string; tone: "info" | "error" } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("submit");
    setMessage(null);
    try {
      if (step === "identity") {
        await startEmailLogin(identity.trim());
        setStep("code");
        setMessage({
          tone: "info",
          text: "若帳號可使用電子郵件登入，驗證碼將寄送至已登記的信箱。",
        });
      } else {
        onAuthenticated(await verifyEmailLogin(identity.trim(), code));
      }
    } catch (error) {
      setMessage({
        tone: "error",
        text:
          error instanceof ApiError && error.status === 401
            ? "驗證碼無效或已過期，請重新確認。"
            : error instanceof Error
              ? error.message
              : "登入暫時無法完成。",
      });
    } finally {
      setBusy(null);
    }
  }

  async function passkeyLogin() {
    setBusy("passkey");
    setMessage(null);
    try {
      onAuthenticated(await loginWithPasskey());
    } catch (error) {
      setMessage({ tone: "error", text: passkeyError(error) });
    } finally {
      setBusy(null);
    }
  }

  async function resend() {
    setBusy("resend");
    try {
      await startEmailLogin(identity.trim());
      setMessage({
        tone: "info",
        text: "若可重新寄送，驗證碼將寄至已登記信箱；伺服器可能有冷卻時間。",
      });
    } catch (error) {
      setMessage({
        tone: "error",
        text: error instanceof Error ? error.message : "目前無法重新寄送。",
      });
    } finally {
      setBusy(null);
    }
  }

  const direction = step === "code" ? 1 : -1;
  const offset = reduced ? 0 : 28;

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      {/* Brand panel: the lab's identity, not a marketing page. */}
      <aside className="relative hidden overflow-hidden bg-primary p-10 text-primary-foreground lg:flex lg:flex-col xl:p-14">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 opacity-[0.09] [background-image:linear-gradient(currentColor_1px,transparent_1px),linear-gradient(90deg,currentColor_1px,transparent_1px)] [background-size:32px_32px] [mask-image:radial-gradient(120%_90%_at_85%_20%,#000,transparent_70%)]"
        />
        <div className="relative flex items-center gap-2.5">
          <BrandMark className="bg-primary-foreground text-primary" />
          <span className="text-[15px] font-bold tracking-[0.08em]">HSULAB</span>
        </div>
        <div className="relative mt-auto max-w-xl">
          <p className="flex items-center gap-2 text-sm text-primary-foreground/70">
            <span className="size-1.5 rounded-full bg-marker" aria-hidden />
            單一入口
          </p>
          <h1 className="mt-4 text-[44px] leading-[1.1] font-semibold tracking-tight text-balance xl:text-[52px]">
            一個帳號，
            <br />
            進入實驗室的每個服務。
          </h1>
          <p className="mt-5 max-w-sm text-[15px] leading-7 text-pretty text-primary-foreground/70">
            網站管理、行事曆與內部工具都從這裡登入；帳號與角色由實驗室管理員統一維護。
          </p>
        </div>
        <p className="relative mt-14 text-xs text-primary-foreground/50">© HsuLab · 國立成功大學</p>
      </aside>

      <main className="flex min-h-dvh flex-col px-5 py-6 sm:px-10 lg:min-h-0 lg:py-10">
        <div className="flex items-center gap-2.5 lg:hidden">
          <BrandMark />
          <span className="text-[15px] font-bold tracking-[0.08em]">HSULAB</span>
          <span className="text-xs text-muted-foreground">單一入口</span>
        </div>

        <section className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center py-10">
          {continuing && (
            <p className="mb-6 flex items-center gap-2.5 rounded-full bg-accent px-4 py-2 text-[13px] text-accent-foreground">
              <KeyRound className="size-4 shrink-0" aria-hidden />
              登入後會繼續前往剛才的應用。
            </p>
          )}

          <div className="relative overflow-hidden">
            <AnimatePresence mode="popLayout" initial={false} custom={direction}>
              <motion.div
                key={step}
                custom={direction}
                initial={{ opacity: 0, x: direction * offset }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -direction * offset }}
                transition={{ type: "spring", stiffness: 380, damping: 36 }}
              >
                {step === "identity" ? (
                  <>
                    <h2 className="text-[28px] font-semibold tracking-tight">登入</h2>
                    <p className="mt-1.5 text-sm text-muted-foreground">
                      使用 Passkey 或電子郵件驗證碼。
                    </p>
                    <Button
                      type="button"
                      size="lg"
                      onClick={() => void passkeyLogin()}
                      disabled={busy !== null}
                      className="mt-8 h-12 w-full rounded-full text-[15px]"
                    >
                      {busy === "passkey" ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <Fingerprint className="size-5" />
                      )}
                      使用 Passkey 登入
                    </Button>
                    <div className="my-7 flex items-center gap-4 text-xs text-muted-foreground">
                      <span className="h-px flex-1 bg-border" />
                      或使用電子郵件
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
                      className="-ml-2 mb-5 inline-flex h-9 items-center gap-1.5 rounded-full px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <ArrowLeft className="size-4" aria-hidden />
                      更換帳號
                    </button>
                    <span className="grid size-12 place-items-center rounded-full bg-accent text-accent-foreground">
                      <Mail className="size-5" aria-hidden />
                    </span>
                    <h2 className="mt-5 text-[28px] font-semibold tracking-tight">輸入驗證碼</h2>
                    <p className="mt-1.5 text-sm text-pretty text-muted-foreground">
                      驗證帳號：<strong className="font-medium text-foreground">{identity}</strong>
                    </p>
                  </>
                )}

                <form onSubmit={submit} className={cn("grid gap-5", step === "code" && "mt-7")}>
                  {step === "identity" ? (
                    <div className="grid gap-2">
                      <Label htmlFor="login-identity">帳號或電子郵件</Label>
                      <Input
                        id="login-identity"
                        required
                        minLength={2}
                        maxLength={254}
                        value={identity}
                        onChange={(event) => setIdentity(event.target.value)}
                        autoComplete="username"
                        placeholder="name@example.com"
                        className="h-12 rounded-xl bg-card px-4 text-[15px]"
                      />
                    </div>
                  ) : (
                    <div className="grid gap-2">
                      <Label htmlFor="login-code">8 位數驗證碼</Label>
                      <OtpInput
                        id="login-code"
                        value={code}
                        onChange={setCode}
                        disabled={busy === "submit"}
                        invalid={message?.tone === "error"}
                      />
                    </div>
                  )}

                  <AnimatePresence initial={false}>
                    {message && (
                      <motion.output
                        key={message.text}
                        initial={reduced ? false : { opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: "auto" }}
                        exit={{ opacity: 0, height: 0 }}
                        role={message.tone === "error" ? "alert" : "status"}
                        className={cn(
                          "block overflow-hidden rounded-xl px-4 py-3 text-sm leading-6",
                          message.tone === "error"
                            ? "bg-destructive/10 text-destructive"
                            : "bg-accent text-accent-foreground",
                        )}
                      >
                        {message.text}
                      </motion.output>
                    )}
                  </AnimatePresence>

                  <Button
                    type="submit"
                    size="lg"
                    variant={step === "identity" ? "outline" : "default"}
                    disabled={busy !== null || (step === "code" && code.length < 8)}
                    className="h-12 w-full rounded-full text-[15px]"
                  >
                    {busy === "submit" && <Loader2 className="animate-spin" />}
                    {busy === "submit"
                      ? "處理中…"
                      : step === "identity"
                        ? "寄送驗證碼"
                        : "完成登入"}
                    {busy !== "submit" && <ArrowRight />}
                  </Button>
                </form>

                {step === "code" ? (
                  <p className="mt-5 text-center text-sm text-muted-foreground">
                    沒收到？
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => void resend()}
                      className="ml-1 font-medium text-foreground underline-offset-4 hover:underline disabled:opacity-50"
                    >
                      {busy === "resend" ? "寄送中…" : "重新寄送驗證碼"}
                    </button>
                  </p>
                ) : (
                  <p className="mt-8 text-center text-xs text-muted-foreground">
                    首次使用 Passkey？請先用電子郵件登入後，在「帳號安全」註冊。
                  </p>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        </section>

        <p className="text-center text-xs text-muted-foreground lg:hidden">© HsuLab</p>
      </main>
    </div>
  );
}
