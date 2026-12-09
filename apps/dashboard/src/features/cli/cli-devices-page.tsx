import { ArrowRight, Laptop } from "lucide-react";
import { useState, type FormEvent } from "react";
import { getSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { FieldRow, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState, Notice, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Button } from "@ncku-hsulab/ui/button";
import { OtpInput } from "@/features/auth/components/otp-input";
import { displayCode } from "@/features/auth/components/otp-code";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";

const CODE_LENGTH = 10;

/** Sessions created by approving the CLI are labelled by Portal itself (cliSessionLabel). */
const isCliSession = (session: AccountSession) => /^HsuLab CLI(?: \(.*\))?$/.test(session.device);

/** "HsuLab CLI (lab-gpu-01.local)" → "lab-gpu-01": the machine's own name, without mDNS noise. */
function machineName(label: string) {
  const name = /^HsuLab CLI \((.*)\)$/.exec(label)?.[1] ?? "";
  return name.replace(/\.(local|lan|home)$/i, "") || "未命名的電腦";
}

function daysLeft(expiresAt: string, now: number) {
  const days = Math.ceil((Date.parse(expiresAt) - now) / 86_400_000);
  return days <= 1 ? "明天到期" : `${days} 天後到期`;
}

/** hsulab-cli › 裝置 (a tab of the CLI section, whose header names it): the machines signed in with the CLI, and approving one by its code. */
export function CliDevicesPage() {
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [sessions, reload] = useResource(getSessions, ["account", "sessions"], false, true);
  const [pending, setPending] = useState<AccountSession | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  const [now] = useState(() => Date.now());

  function submitCode(event: FormEvent) {
    event.preventDefault();
    if (code.length !== CODE_LENGTH) {
      setCodeError("代碼是 10 個英數字，例如 ABCDE-FGHJK。");
      return;
    }
    // The device page is served by the sign-in service; it shows the request's device name and
    // address before anything is granted. `from=devices` brings its 回到單一入口 back here.
    const formatted = displayCode(code);
    window.location.assign(`/device?user_code=${encodeURIComponent(formatted)}&from=devices`);
  }

  async function signOut() {
    if (!pending || working) return;
    setWorking(true);
    setError("");
    try {
      await revokeSession(pending.id);
      reload();
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法登出這台電腦。"));
    } finally {
      setPending(null);
      setWorking(false);
    }
  }

  const machines =
    sessions.status === "ready"
      ? sessions.value.filter(
          (session) => isCliSession(session) && Date.parse(session.expiresAt) > now,
        )
      : [];
  const rows = useRememberedCount(
    "cli-devices",
    sessions.status === "ready" ? machines.length : undefined,
    2,
  );

  return (
    <>
      <div className="grid gap-6">
        <div className="min-w-0">
          {error && (
            <Notice tone="error" className="mb-3">
              {error}
            </Notice>
          )}
          <PageState
            status={sessions.status}
            message={sessions.status === "error" ? sessions.message : undefined}
            onRetry={reload}
            skeleton={<ListSkeleton variant="navigation" caption rows={rows} />}
          >
            {sessions.status !== "ready" ? null : machines.length === 0 ? (
              <EmptyState
                icon={<Laptop />}
                title="還沒有電腦登入"
                info="在終端機執行 hsulab auth login 後，會出現在這裡。"
              />
            ) : (
              <Section caption={`已登入的電腦 · ${machines.length} 台`} label="已登入的電腦">
                {machines.map((session) => (
                  <ValueRow
                    key={session.id}
                    icon={Laptop}
                    label={machineName(session.device)}
                    detail={[
                      `${formatShortDate(session.createdAt)} 登入`,
                      daysLeft(session.expiresAt, now),
                      session.ipAddress,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    trailing={
                      <RowButton
                        destructive
                        label={`登出 ${machineName(session.device)}`}
                        onClick={() => setPending(session)}
                      >
                        登出
                      </RowButton>
                    }
                  />
                ))}
              </Section>
            )}
          </PageState>
        </div>

        <form onSubmit={submitCode} noValidate className="min-w-0">
          <Section
            caption="用代碼登入"
            info="沒有瀏覽器的電腦，執行 hsulab auth login --device 後會顯示一組 10 個英數字的代碼。"
            footer={
              <span className={cn(codeError && "text-destructive")} aria-live="polite">
                {codeError || "下一步會顯示是哪台電腦要求登入。"}
              </span>
            }
          >
            <FieldRow id="cli-code" label="代碼" stacked>
              <div className="pb-2">
                <OtpInput
                  id="cli-code"
                  value={code}
                  onChange={(value) => {
                    setCode(value);
                    setCodeError("");
                  }}
                  length={CODE_LENGTH}
                  kind="alphanumeric"
                  invalid={Boolean(codeError)}
                  name="device-code"
                  label="10 個英數字的裝置代碼"
                />
              </div>
            </FieldRow>
          </Section>
          <Button
            type="submit"
            disabled={code.length !== CODE_LENGTH}
            className="h-11 w-full rounded-full"
          >
            繼續
            <ArrowRight aria-hidden />
          </Button>
        </form>
      </div>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void signOut()}
        title={pending ? `登出 ${machineName(pending.device)}？` : "登出這台電腦？"}
        description="那台電腦的 hsulab 會立即失效，需要重新執行 hsulab auth login。"
        confirmLabel="登出"
      />
    </>
  );
}
