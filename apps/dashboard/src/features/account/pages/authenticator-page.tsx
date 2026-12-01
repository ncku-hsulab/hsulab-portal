import { CheckCircle2, Loader2, ShieldCheck, Smartphone } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { disableTotp, getMfaStatus, regenerateRecoveryCodes, startTotpSetup } from "@/api/client";
import type { TotpSetup } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { TabIntro } from "@/components/tab-intro";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { formatShortDate } from "@/lib/format-date";
import { RecoveryCodesStep, StepSlide, TotpSetupFlow } from "../components/totp-setup";

type Step =
  | { name: "status" }
  | { name: "setup"; setup: TotpSetup }
  | { name: "codes"; codes: string[] };

const order = { status: 0, setup: 1, codes: 1 } as const;

/**
 * The authenticator (TOTP) as a second step after email or GitHub / Discord sign-in,
 * with its recovery codes. Setup runs as three short steps that slide forward.
 */
export function AuthenticatorPage({
  recovery = false,
  onRecovered,
}: { recovery?: boolean; onRecovered?: () => Promise<void> } = {}) {
  const [status, reload] = useResource(getMfaStatus, ["account", "mfa"]);
  const [step, setStep] = useState<Step>({ name: "status" });
  const [direction, setDirection] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<"disable" | "regenerate" | null>(null);
  const reauth = useReauth();
  // `?setup=1` (帳號安全 › 概覽 「設定」): start the setup at once, once.
  const autoStart = useRef(new URLSearchParams(window.location.search).get("setup") === "1");
  useEffect(() => {
    if (!autoStart.current || status.status !== "ready") return;
    autoStart.current = false;
    const url = new URL(window.location.href);
    url.searchParams.delete("setup");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    if (status.value.available && !status.value.totpEnabled) void begin();
    // `begin` reads the latest state when it runs; this runs once, when the status arrives.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [status.status]);

  function go(next: Step) {
    setDirection(order[next.name] >= order[step.name] ? 1 : -1);
    setError("");
    setStep(next);
  }

  async function begin() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      go({ name: "setup", setup: await reauth(startTotpSetup) });
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法開始設定。"));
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
        go({ name: "codes", codes: await reauth(regenerateRecoveryCodes) });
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
  else if (step.name === "setup")
    body = (
      <TotpSetupFlow
        setup={step.setup}
        onCancel={() => go({ name: "status" })}
        onConfirmed={() => {
          if (!recovery) reload();
        }}
        onFinished={() => {
          if (recovery && onRecovered)
            void onRecovered().catch((failure: unknown) =>
              toast.error(errorMessage(failure, "暫時無法登出，請再試一次。")),
            );
          else go({ name: "status" });
        }}
        finishLabel={recovery ? "我已保存，重新登入" : "我已妥善保存"}
      />
    );
  else if (step.name === "codes")
    body = (
      <RecoveryCodesStep
        codes={step.codes}
        finishLabel="我已妥善保存"
        onFinished={() => go({ name: "status" })}
      />
    );
  else if (!status.value.available)
    body = <Notice tone="info">驗證器服務暫時無法使用，請聯絡管理員。</Notice>;
  else if (!status.value.totpEnabled)
    body = (
      <div className="py-2">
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
        <div className="flex items-center gap-3.5 py-2">
          <CheckCircle2 className="size-6 shrink-0 text-success" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="font-medium">驗證器已啟用</p>
            <p className="mt-0.5 text-[13px] text-muted-foreground">
              {status.value.confirmedAt && `啟用於 ${formatShortDate(status.value.confirmedAt)}`}
            </p>
          </div>
        </div>
        <h2 className="mt-7 mb-2 px-1 text-[13px] font-medium text-muted-foreground">復原碼</h2>
        <div className="flex flex-wrap items-center gap-3 py-2">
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
      {/* The recovery screen stands alone; in 帳號安全 the section header names the page. */}
      {recovery ? (
        <PageHeader title="驗證器與復原碼" />
      ) : (
        <TabIntro>
          用 Email 或 GitHub／Discord 登入時的第二步驗證，以及手機遺失時用的復原碼。
        </TabIntro>
      )}
      <StepSlide stepKey={step.name} direction={direction}>
        {body}
      </StepSlide>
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
