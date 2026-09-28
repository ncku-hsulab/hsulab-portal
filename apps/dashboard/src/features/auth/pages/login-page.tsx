import { ArrowLeft, Fingerprint, Loader2 } from "lucide-react";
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

/** Sign in with a Passkey, or with an 8-digit code sent by email. */
export function LoginPage({
  onAuthenticated,
  continuing,
}: {
  onAuthenticated: (me: Me) => void;
  /** An app is waiting for this sign-in (a validated returnTo is present). */
  continuing: boolean;
}) {
  const [identity, setIdentity] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"identity" | "code">("identity");
  const [busy, setBusy] = useState<"passkey" | "submit" | "resend" | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("submit");
    setMessage(null);
    try {
      if (step === "identity") {
        await startEmailLogin(identity.trim());
        setStep("code");
      } else {
        onAuthenticated(await verifyEmailLogin(identity.trim(), code));
      }
    } catch (error) {
      setMessage({
        error: true,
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
      setMessage({ error: true, text: passkeyError(error) });
    } finally {
      setBusy(null);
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
        text: error instanceof Error ? error.message : "目前無法重新寄送。",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {/* The lab's identity only: mark, wordmark and affiliation; no slogans. */}
      <aside
        aria-hidden
        className="flex min-h-48 flex-col justify-between gap-8 bg-primary p-6 text-primary-foreground sm:p-10 lg:min-h-0 xl:p-14"
      >
        <BrandMark className="bg-primary-foreground text-primary" />
        <div>
          <p className="mb-4 font-mono text-[11px] tracking-[0.12em] text-primary-foreground/60">
            國立成功大學 / 敏求智慧運算學院
          </p>
          <p className="text-[64px] leading-[0.8] font-extrabold tracking-[-0.04em] sm:text-[88px] xl:text-[128px]">
            HSU<span className="text-marker">LAB.</span>
          </p>
          <p className="mt-4 text-sm text-primary-foreground/70">單一入口</p>
        </div>
      </aside>

      <main className="flex px-5 py-10 sm:px-10">
        <div className="m-auto w-full max-w-[360px] max-lg:mt-0">
          {step === "identity" ? (
            <>
              <h1 className="text-[28px] font-semibold tracking-tight">登入</h1>
              <p className="mt-1.5 text-sm text-muted-foreground">
                {continuing
                  ? "登入後會返回原本的應用。"
                  : "使用 Passkey 或電子郵件驗證碼登入 HsuLab 帳號。"}
              </p>
              <Button
                type="button"
                onClick={() => void passkeyLogin()}
                disabled={busy !== null}
                className="mt-8 h-11 w-full rounded-full"
              >
                {busy === "passkey" ? <Loader2 className="animate-spin" /> : <Fingerprint />}
                使用 Passkey
              </Button>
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
                className="-ml-1 mb-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
              >
                <ArrowLeft className="size-4" aria-hidden />
                返回
              </button>
              <h1 className="text-2xl font-semibold tracking-tight">輸入驗證碼</h1>
              <p className="mt-1.5 text-sm text-muted-foreground">
                若 <span className="text-foreground">{identity}</span>{" "}
                可使用電子郵件登入，驗證碼已寄出。
              </p>
            </>
          )}

          <form onSubmit={submit} className={cn("grid gap-4", step === "code" && "mt-7")}>
            {step === "identity" ? (
              <div className="grid gap-1.5">
                <Label htmlFor="login-identity">帳號或電子郵件</Label>
                <Input
                  id="login-identity"
                  required
                  minLength={2}
                  maxLength={254}
                  value={identity}
                  onChange={(event) => setIdentity(event.target.value)}
                  autoComplete="username"
                  className="h-11 rounded-xl bg-card"
                />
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

            {message && (
              <p
                role={message.error ? "alert" : "status"}
                className={cn(
                  "text-sm",
                  message.error ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {message.text}
              </p>
            )}

            <Button
              type="submit"
              variant={step === "identity" ? "outline" : "default"}
              disabled={busy !== null || (step === "code" && code.length < 8)}
              className="h-11 w-full rounded-full"
            >
              {busy === "submit" && <Loader2 className="animate-spin" />}
              {step === "identity" ? "寄送驗證碼" : "登入"}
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
        </div>
      </main>
    </div>
  );
}
