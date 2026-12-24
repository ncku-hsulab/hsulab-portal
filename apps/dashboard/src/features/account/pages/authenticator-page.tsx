import { KeyRound, RefreshCw, ShieldCheck, ShieldOff, Smartphone } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { disableTotp, getMfaStatus, regenerateRecoveryCodes, startTotpSetup } from "@/api/client";
import type { TotpSetup } from "@/api/contract";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { Notice, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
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
  startSetup = false,
  onCancelSetup,
}: {
  recovery?: boolean;
  onRecovered?: () => Promise<void>;
  /** Begin the setup as soon as the status arrives (the recovery screen's 改用驗證器). */
  startSetup?: boolean;
  /** Leaving the setup returns here instead of to the status rows. */
  onCancelSetup?: () => void;
} = {}) {
  const [status, reload] = useResource(getMfaStatus, ["account", "mfa"]);
  const [step, setStep] = useState<Step>({ name: "status" });
  const [direction, setDirection] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState<"disable" | "regenerate" | null>(null);
  const reauth = useReauth();
  // Starting at once shows only the pending mark until the setup step is on screen.
  const [starting, setStarting] = useState(startSetup);
  // `?setup=1` (帳號安全 › 概覽 「設定」): start the setup at once, once.
  const autoStart = useRef(
    startSetup || new URLSearchParams(window.location.search).get("setup") === "1",
  );
  useEffect(() => {
    if (!autoStart.current || status.status !== "ready") return;
    autoStart.current = false;
    const url = new URL(window.location.href);
    if (url.searchParams.has("setup")) {
      url.searchParams.delete("setup");
      window.history.replaceState(window.history.state, "", url.pathname + url.search);
    }
    if (status.value.available && !status.value.totpEnabled)
      void begin().finally(() => setStarting(false));
    else setStarting(false);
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
        toast.success("已停用驗證器");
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
  if (status.status !== "ready") body = null;
  else if (step.name === "setup")
    body = (
      <TotpSetupFlow
        setup={step.setup}
        onCancel={() => (onCancelSetup ? onCancelSetup() : go({ name: "status" }))}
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
    body = <Notice tone="info">驗證器暫時無法使用，請聯絡管理員。</Notice>;
  else if (!status.value.totpEnabled)
    body = (
      <>
        <Section
          label="驗證器"
          footer="開啟後，用 Email、GitHub 或 Discord 登入時要再輸入驗證器的代碼。"
        >
          <ValueRow icon={Smartphone} label="驗證器" value="未開啟" />
          <ActionRow
            icon={ShieldCheck}
            label="設定驗證器"
            busy={busy}
            onClick={() => void begin()}
          />
        </Section>
        {error && <Notice tone="error">{error}</Notice>}
      </>
    );
  else {
    const left = status.value.recoveryCodesRemaining;
    body = (
      <>
        <Section label="驗證器">
          <ValueRow
            icon={Smartphone}
            label="驗證器"
            // On is the normal state: said once, quietly, in the row's second line.
            detail={
              status.value.confirmedAt
                ? `${formatShortDate(status.value.confirmedAt)} 開啟`
                : "已開啟"
            }
          />
        </Section>
        <Section
          caption="復原碼"
          info="手機遺失時，用一組復原碼代替驗證器的代碼。每組只能用一次。"
          footer={left <= 3 ? "快用完了，重新產生一組。" : undefined}
        >
          <ValueRow
            icon={KeyRound}
            label="剩餘"
            value={`${left} 組`}
            tone={left <= 3 ? "warn" : "default"}
          />
          <ActionRow
            icon={RefreshCw}
            label="重新產生復原碼"
            onClick={() => setConfirming("regenerate")}
          />
        </Section>
        {error && (
          <Notice tone="error" className="mb-7">
            {error}
          </Notice>
        )}
        <Section label="停用">
          <ActionRow
            icon={ShieldOff}
            label="停用驗證器"
            destructive
            onClick={() => setConfirming("disable")}
          />
        </Section>
      </>
    );
  }

  return (
    <>
      {/* The recovery screen stands alone; in 帳號安全 the section header names the page. */}
      {recovery && <PageHeader phoneTitle="bar" title="驗證器與復原碼" />}
      <StepSlide stepKey={step.name} direction={direction}>
        {recovery && (status.status === "loading" || (starting && status.status === "ready")) ? (
          // The recovery screen is a ceremony: no list placeholder, only the small mark.
          <PendingIndicator pending className="mx-auto block" />
        ) : (
          <PageState
            status={status.status}
            message={status.status === "error" ? status.message : undefined}
            onRetry={reload}
            skeleton={<ListSkeleton variant="value" groups={2} rows={2} />}
          >
            {body}
          </PageState>
        )}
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
            ? "登入時不再需要驗證器的代碼，復原碼也會失效。"
            : "舊的復原碼會全部失效。"
        }
        confirmLabel={confirming === "disable" ? "停用" : "重新產生"}
      />
    </>
  );
}
