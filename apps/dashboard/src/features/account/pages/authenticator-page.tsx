import { CheckCircle2, Copy, ExternalLink, Loader2, ShieldCheck, Smartphone } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import QRCode from "qrcode";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  confirmTotp,
  disableTotp,
  getMfaStatus,
  regenerateRecoveryCodes,
  startTotpSetup,
} from "@/api/client";
import type { TotpSetup } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { OtpInput } from "@/features/auth/components/otp-input";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { formatShortDate } from "@/lib/format-date";
import { RecoveryCodes } from "../components/recovery-codes";

type Step =
  | { name: "status" }
  | { name: "scan"; setup: TotpSetup }
  | { name: "verify"; setup: TotpSetup }
  | { name: "codes"; codes: string[]; duringSetup: boolean };

const order = { status: 0, scan: 1, verify: 2, codes: 3 } as const;

/** The key in groups of four, easier to type into an authenticator by hand. */
const grouped = (secret: string) => secret.match(/.{1,4}/g)?.join(" ") ?? secret;

function StepHeading({
  index,
  title,
  children,
}: {
  index?: number;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-5">
      {index !== undefined && (
        <p className="mb-1 font-mono text-[11px] tracking-[0.12em] text-muted-foreground">
          步驟 {index} / 3
        </p>
      )}
      <h2 className="text-lg font-semibold">{title}</h2>
      {children && <p className="mt-1 text-sm text-muted-foreground">{children}</p>}
    </div>
  );
}

/**
 * The authenticator (TOTP) as a second step after email or GitHub / Discord sign-in,
 * with its recovery codes. Setup runs as three short steps that slide forward.
 */
export function AuthenticatorPage({
  recovery = false,
  onRecovered,
}: { recovery?: boolean; onRecovered?: () => Promise<void> } = {}) {
  const reduced = useReducedMotion();
  const [status, reload] = useResource(getMfaStatus, ["account", "mfa"]);
  const [step, setStep] = useState<Step>({ name: "status" });
  const [direction, setDirection] = useState(1);
  const [qr, setQr] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<"disable" | "regenerate" | null>(null);
  const reauth = useReauth();

  function go(next: Step) {
    setDirection(order[next.name] >= order[step.name] ? 1 : -1);
    setError("");
    setStep(next);
  }

  const setupUri = step.name === "scan" || step.name === "verify" ? step.setup.uri : null;
  useEffect(() => {
    if (!setupUri) return;
    let alive = true;
    QRCode.toDataURL(setupUri, {
      margin: 1,
      width: 440,
      color: { dark: "#191c18", light: "#ffffff" },
    })
      .then((url) => alive && setQr(url))
      .catch(() => alive && setQr(""));
    return () => {
      alive = false;
    };
  }, [setupUri]);

  async function begin() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      go({ name: "scan", setup: await reauth(startTotpSetup) });
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法開始設定。"));
    } finally {
      setBusy(false);
    }
  }

  async function verify() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const codes = await reauth(() => confirmTotp(code));
      setCode("");
      go({ name: "codes", codes, duringSetup: true });
      if (!recovery) reload();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "代碼不正確，請確認驗證器上的最新代碼。"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmAction() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (confirming === "disable") {
        await reauth(disableTotp);
        reload();
        toast.success("驗證器已停用，復原碼也已失效。");
      } else {
        go({ name: "codes", codes: await reauth(regenerateRecoveryCodes), duringSetup: false });
        reload();
      }
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法完成，請稍後再試。"));
    } finally {
      setConfirming(null);
      setBusy(false);
    }
  }

  async function copySecret(secret: string) {
    try {
      await navigator.clipboard.writeText(secret);
      toast.success("已複製設定金鑰。");
    } catch {
      toast.error("無法複製，請手動輸入。");
    }
  }

  let body: ReactNode;
  if (status.status !== "ready")
    body = (
      <DataState
        status={status.status}
        message={status.status === "error" ? status.message : undefined}
        onRetry={reload}
        rows={2}
      />
    );
  else if (step.name === "scan")
    body = (
      <>
        <StepHeading index={1} title="加入驗證器 App">
          用 Google Authenticator、1Password、Authy 等 App 掃描 QR code。
        </StepHeading>
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-start">
          <div className="grid size-[180px] shrink-0 place-items-center rounded-xl border border-border bg-white p-2">
            {qr ? (
              <img src={qr} alt="驗證器設定 QR code" className="size-full" />
            ) : (
              <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
            )}
          </div>
          <div className="w-full min-w-0 text-sm">
            <p className="text-muted-foreground">在這支手機上設定？</p>
            <Button asChild variant="outline" className="mt-2 w-full rounded-full sm:w-auto">
              <a href={step.setup.uri}>
                <ExternalLink />
                用驗證器 App 開啟
              </a>
            </Button>
            <p className="mt-4 text-muted-foreground">或手動輸入金鑰</p>
            <button
              type="button"
              onClick={() => void copySecret(step.setup.secret)}
              className="mt-1.5 flex w-full items-center justify-between gap-2 rounded-xl bg-muted px-3 py-2.5 text-left font-mono text-[13px] tracking-wide hover:bg-muted/70"
            >
              {grouped(step.setup.secret)}
              <Copy className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="sr-only">複製金鑰</span>
            </button>
          </div>
        </div>
        <div className="mt-5 flex gap-2">
          <Button variant="ghost" className="rounded-full" onClick={() => go({ name: "status" })}>
            取消
          </Button>
          <Button
            className="ml-auto rounded-full"
            onClick={() => go({ name: "verify", setup: step.setup })}
          >
            下一步
          </Button>
        </div>
      </>
    );
  else if (step.name === "verify")
    body = (
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void verify();
        }}
      >
        <StepHeading index={2} title="輸入驗證器上的代碼">
          代碼每 30 秒更新一次，輸入目前顯示的 6 位數。
        </StepHeading>
        <Label htmlFor="totp-code" className="sr-only">
          6 位數代碼
        </Label>
        <div className="max-w-sm">
          <OtpInput
            id="totp-code"
            length={6}
            value={code}
            onChange={setCode}
            disabled={busy}
            invalid={Boolean(error)}
          />
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <div className="mt-6 flex gap-2">
          <Button
            type="button"
            variant="ghost"
            className="rounded-full"
            onClick={() => go({ name: "scan", setup: step.setup })}
          >
            上一步
          </Button>
          <Button type="submit" className="ml-auto rounded-full" disabled={busy || code.length < 6}>
            {busy && <Loader2 className="animate-spin" />}
            確認
          </Button>
        </div>
      </form>
    );
  else if (step.name === "codes")
    body = (
      <>
        <StepHeading index={step.duringSetup ? 3 : undefined} title="保存復原碼">
          手機遺失時，可以用一組復原碼代替驗證器登入；每組只能用一次，離開此頁後不會再顯示。
        </StepHeading>
        <RecoveryCodes codes={step.codes} />
        <Button
          className="mt-5 w-full rounded-full sm:w-auto"
          onClick={() => {
            if (recovery && onRecovered)
              void onRecovered().catch((failure: unknown) =>
                toast.error(errorMessage(failure, "暫時無法登出，請再試一次。")),
              );
            else go({ name: "status" });
          }}
        >
          {recovery ? "我已保存，重新登入" : "我已妥善保存"}
        </Button>
      </>
    );
  else if (!status.value.available)
    body = <Notice tone="info">驗證器服務暫時無法使用，請聯絡管理員。</Notice>;
  else if (!status.value.totpEnabled)
    body = (
      <div className="rounded-2xl border border-border bg-card p-5">
        <span className="mb-3 grid size-11 place-items-center rounded-full bg-muted">
          <Smartphone className="size-5" aria-hidden />
        </span>
        <h2 className="font-semibold">尚未啟用驗證器</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          啟用後，用電子郵件或 GitHub／Discord 登入時，還需要輸入驗證器上的代碼；Passkey
          登入不受影響。
        </p>
        {error && (
          <p role="alert" className="mt-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button className="mt-5 rounded-full" onClick={() => void begin()} disabled={busy}>
          {busy ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
          設定驗證器
        </Button>
      </div>
    );
  else
    body = (
      <>
        <div className="flex items-center gap-3.5 rounded-2xl border border-border bg-card px-4 py-4">
          <CheckCircle2 className="size-6 shrink-0 text-success" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-medium">驗證器已啟用</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {status.value.confirmedAt && `啟用於 ${formatShortDate(status.value.confirmedAt)}`}
            </p>
          </div>
        </div>
        <h2 className="mt-7 mb-2 px-1 text-[13px] font-medium text-muted-foreground">復原碼</h2>
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-card px-4 py-4">
          <p className="min-w-0 flex-1 text-sm">
            剩{" "}
            <span className="font-semibold tabular-nums">
              {status.value.recoveryCodesRemaining}
            </span>{" "}
            組可用
            {status.value.recoveryCodesRemaining <= 3 && (
              <span className="mt-0.5 block text-[13px] text-warning">
                快用完了，建議重新產生。
              </span>
            )}
          </p>
          <Button
            variant="outline"
            className="rounded-full"
            onClick={() => setConfirming("regenerate")}
          >
            重新產生
          </Button>
        </div>
        {error && (
          <Notice tone="error" className="mt-4">
            {error}
          </Notice>
        )}
        <Button
          variant="ghost"
          className="mt-6 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setConfirming("disable")}
        >
          停用驗證器
        </Button>
      </>
    );

  return (
    <>
      <PageHeader title="驗證器與復原碼" />
      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <motion.div
          key={step.name}
          custom={direction}
          initial={reduced ? false : { opacity: 0, x: 20 * direction }}
          animate={{ opacity: 1, x: 0 }}
          exit={
            reduced ? undefined : { opacity: 0, x: -20 * direction, transition: { duration: 0.12 } }
          }
          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        >
          {body}
        </motion.div>
      </AnimatePresence>
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        destructive={confirming === "disable"}
        busy={busy}
        onConfirm={() => void confirmAction()}
        title={confirming === "disable" ? "停用驗證器？" : "重新產生復原碼？"}
        description={
          confirming === "disable"
            ? "停用後，登入只需要第一步；所有復原碼也會失效。"
            : "舊的復原碼會全部失效，請保存新的一組。"
        }
        confirmLabel={confirming === "disable" ? "停用" : "重新產生"}
      />
    </>
  );
}
