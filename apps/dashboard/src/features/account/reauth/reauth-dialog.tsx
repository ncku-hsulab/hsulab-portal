import { ArrowLeft, Fingerprint, Loader2, Mail, ShieldCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError, getReauthStatus, startReauthEmail, verifyReauthEmail } from "@/api/client";
import type { ReauthResult, ReauthStatus } from "@/api/contract";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { OtpInput } from "@/features/auth/components/otp-input";
import { passkeyError, reverifyWithPasskey } from "@/features/auth/lib/passkeys";
import { errorMessage } from "@/lib/errors";

type Step =
  | { name: "loading" }
  | { name: "choose"; status: ReauthStatus }
  | { name: "email"; status: ReauthStatus }
  | { name: "unavailable"; message: string };

/**
 * Proves it is still the signed-in account before a sensitive change: one of its Passkeys, or
 * an email code to its own address (plus the authenticator when one is enrolled). Nothing here
 * signs anyone in or out; on success the caller retries its action once.
 */
export function ReauthDialog({
  open,
  userId,
  onDone,
}: {
  open: boolean;
  userId: string;
  onDone: (ok: boolean) => void;
}) {
  const [step, setStep] = useState<Step>({ name: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [code, setCode] = useState("");
  const [second, setSecond] = useState<"totp" | "recovery">("totp");
  const [totpCode, setTotpCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setStep({ name: "loading" });
    setError("");
    setCode("");
    setTotpCode("");
    setRecoveryCode("");
    setSecond("totp");
    getReauthStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        // Verified meanwhile (e.g. in another tab): nothing to ask.
        if (status.recentUntil && Date.parse(status.recentUntil) > Date.now() + 5_000)
          return onDone(true);
        setStep({ name: "choose", status });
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
  }, [open]);

  // Keyboard and screen-reader users land in the code field once the code is on its way.
  useEffect(() => {
    if (step.name === "email") document.getElementById("reauth-email-code")?.focus();
  }, [step.name]);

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

  async function run(task: () => Promise<void>, fallback: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await task();
    } catch (failure) {
      // An ended session already returned the app to sign-in.
      if (failure instanceof ApiError && failure.status === 401) return onDone(false);
      setError(fallback === "passkey" ? passkeyError(failure) : errorMessage(failure, fallback));
    } finally {
      setBusy(false);
    }
  }

  const status = step.name === "choose" || step.name === "email" ? step.status : null;

  async function submitEmail(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!status) return;
    await run(async () => {
      finish(
        await verifyReauthEmail({
          code,
          ...(status.mfa
            ? second === "totp"
              ? { totpCode }
              : { recoveryCode: recoveryCode.trim() }
            : {}),
        }),
      );
    }, "驗證未完成，請再試一次。");
  }

  const ready =
    code.length === 8 &&
    (!status?.mfa || (second === "totp" ? totpCode.length === 6 : recoveryCode.trim().length >= 8));

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onDone(false)}>
      <DialogContent
        // A code being typed is not lost to a stray tap; close with the buttons or Esc.
        onInteractOutside={(event) => event.preventDefault()}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl sm:max-w-md"
      >
        <DialogHeader className="text-left">
          <span className="mb-1 grid size-10 place-items-center rounded-full bg-muted">
            <ShieldCheck className="size-5" aria-hidden />
          </span>
          <DialogTitle>此操作需要重新驗證</DialogTitle>
          <DialogDescription>
            變更登入方式前，請確認是你本人。你仍保持登入，驗證後會直接繼續剛才的操作。
          </DialogDescription>
        </DialogHeader>

        {step.name === "loading" && (
          <output className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            正在準備驗證方式…
          </output>
        )}

        {step.name === "unavailable" && (
          <p role="alert" className="text-sm text-destructive">
            {step.message}
          </p>
        )}

        {step.name === "choose" && (
          <div className="grid gap-2.5">
            {step.status.passkey && (
              <Button
                className="h-12 rounded-full text-[15px]"
                disabled={busy}
                onClick={() => void run(async () => finish(await reverifyWithPasskey()), "passkey")}
              >
                {busy ? <Loader2 className="animate-spin" /> : <Fingerprint />}
                使用 Passkey 驗證
              </Button>
            )}
            <Button
              variant={step.status.passkey ? "outline" : "default"}
              className="h-12 rounded-full text-[15px]"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await startReauthEmail();
                  setStep({ name: "email", status: step.status });
                }, "驗證碼暫時無法寄出，請稍後再試。")
              }
            >
              {busy && !step.status.passkey ? <Loader2 className="animate-spin" /> : <Mail />}
              寄驗證碼到 {step.status.email}
            </Button>
            {step.status.mfa && (
              <p className="px-1 text-[13px] text-muted-foreground">
                使用驗證碼時，也需要驗證器代碼或復原碼。
              </p>
            )}
          </div>
        )}

        {step.name === "email" && (
          <form onSubmit={(event) => void submitEmail(event)} className="grid gap-4">
            <button
              type="button"
              onClick={() => {
                setError("");
                setStep({ name: "choose", status: step.status });
              }}
              className="-mb-1 inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft className="size-4" aria-hidden />
              其他方式
            </button>
            <div className="grid gap-2">
              <Label htmlFor="reauth-email-code">寄到 {step.status.email} 的 8 位數驗證碼</Label>
              <OtpInput
                id="reauth-email-code"
                value={code}
                onChange={setCode}
                disabled={busy}
                invalid={Boolean(error)}
              />
            </div>
            {step.status.mfa &&
              (second === "totp" ? (
                <div className="grid gap-2">
                  <Label htmlFor="reauth-totp">驗證器 App 的 6 位數代碼</Label>
                  <OtpInput
                    id="reauth-totp"
                    length={6}
                    value={totpCode}
                    onChange={setTotpCode}
                    disabled={busy}
                  />
                </div>
              ) : (
                <div className="grid gap-2">
                  <Label htmlFor="reauth-recovery">復原碼</Label>
                  <Input
                    id="reauth-recovery"
                    value={recoveryCode}
                    onChange={(event) => setRecoveryCode(event.target.value)}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="xxxx-xxxx"
                    className="h-12 rounded-full bg-card font-mono tracking-wider"
                  />
                </div>
              ))}
            {step.status.mfa && (
              <button
                type="button"
                onClick={() => setSecond(second === "totp" ? "recovery" : "totp")}
                className="w-fit text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
              >
                {second === "totp" ? "手機不在身邊？改用復原碼" : "改用驗證器代碼"}
              </button>
            )}
            <Button
              type="submit"
              disabled={busy || !ready}
              className="h-12 rounded-full text-[15px]"
            >
              {busy && <Loader2 className="animate-spin" />}
              驗證並繼續
            </Button>
          </form>
        )}

        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
        <Button
          variant="ghost"
          className="rounded-full text-muted-foreground"
          disabled={busy}
          onClick={() => onDone(false)}
        >
          取消，不執行這項操作
        </Button>
      </DialogContent>
    </Dialog>
  );
}
