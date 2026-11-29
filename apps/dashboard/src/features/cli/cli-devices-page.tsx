import { ArrowRight, Laptop, LogOut } from "lucide-react";
import { useState, type FormEvent } from "react";
import { getSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import { BrandMark } from "@/app/components/brand-mark";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { OtpInput } from "@/features/auth/components/otp-input";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";

const CODE_LENGTH = 8;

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

/** hsulab-cli › 裝置: the machines signed in with the CLI, and approving one by its code. */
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
      setCodeError("代碼是 8 個英數字，例如 WDJB-MJHT。");
      return;
    }
    // The device page is served by the sign-in service; it shows the request's device name and
    // address before anything is granted. `from=devices` brings its 回到單一入口 back here.
    const formatted = `${code.slice(0, 4)}-${code.slice(4)}`;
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

  return (
    <>
      <PageHeader title="裝置" />

      <div className="grid gap-12 xl:grid-cols-[minmax(0,1fr)_22rem] xl:gap-16">
        <section aria-labelledby="cli-machines" className="min-w-0">
          <div className="mb-3 flex items-baseline gap-2">
            <h2 id="cli-machines" className="text-[15px] font-semibold">
              已登入的電腦
            </h2>
            {sessions.status === "ready" && machines.length > 0 && (
              <span className="text-[13px] text-muted-foreground tabular-nums">
                {machines.length} 台
              </span>
            )}
          </div>
          {error && (
            <Notice tone="error" className="mb-3">
              {error}
            </Notice>
          )}
          {sessions.status !== "ready" ? (
            <DataState
              status={sessions.status}
              message={sessions.status === "error" ? sessions.message : undefined}
              onRetry={reload}
              rows={2}
            />
          ) : machines.length === 0 ? (
            <div className="flex flex-col items-start gap-2 border-t border-border py-8">
              <p className="text-[15px] font-medium">還沒有電腦登入</p>
              <p className="text-[13.5px] text-muted-foreground">
                在終端機執行 <code className="font-mono text-foreground">hsulab auth login</code>{" "}
                後，會出現在這裡。
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-border border-y border-border">
              {machines.map((session) => (
                <li key={session.id} className="group flex items-center gap-4 py-4">
                  <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-muted text-foreground/80">
                    <Laptop className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-medium" title={session.device}>
                      {machineName(session.device)}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
                      <span>{formatShortDate(session.createdAt)} 登入</span>
                      <span aria-hidden>·</span>
                      <span>{daysLeft(session.expiresAt, now)}</span>
                      {session.ipAddress && (
                        <span
                          className="max-w-[16rem] truncate font-mono text-[12px] text-muted-foreground/80"
                          title={session.ipAddress}
                        >
                          {session.ipAddress}
                        </span>
                      )}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPending(session)}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-medium text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <LogOut className="size-4" aria-hidden />
                    登出
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="cli-code-title" className="w-full max-w-md min-w-0">
          <h2 id="cli-code-title" className="mb-3 text-[15px] font-semibold">
            用代碼登入
          </h2>
          <p className="text-[13.5px] text-pretty text-muted-foreground">
            沒有瀏覽器的電腦，執行後會顯示一組代碼：
          </p>
          <div
            aria-hidden
            className="mt-3 overflow-hidden rounded-2xl bg-[#1f231e] font-mono text-[12.5px] leading-6 text-[#f6f5f0]"
          >
            <div className="flex h-9 items-center gap-2 px-4 text-[#a4ab9f]">
              <BrandMark tone="dark" className="size-3.5" />
              hsulab
            </div>
            <div className="px-4 pb-4">
              <p>
                <span className="text-[#a4ab9f]">$ </span>hsulab auth login --device
              </p>
              <p className="text-[#a4ab9f]">
                → 代碼 <span className="text-[var(--marker)]">WDJB-MJHT</span>
              </p>
            </div>
          </div>
          <form onSubmit={submitCode} className="mt-6" noValidate>
            <label htmlFor="cli-code" className="mb-2 block text-[13px] text-muted-foreground">
              輸入那組代碼
            </label>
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
              label="8 個英數字的裝置代碼"
            />
            <p
              className={cn(
                "mt-2 min-h-5 text-[13px] text-pretty",
                codeError ? "text-destructive" : "text-muted-foreground",
              )}
            >
              {codeError || "下一步會顯示是哪台電腦要求登入。"}
            </p>
            <button
              type="submit"
              disabled={code.length !== CODE_LENGTH}
              className="mt-4 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full bg-primary text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-40"
            >
              繼續
              <ArrowRight className="size-4" aria-hidden />
            </button>
          </form>
        </section>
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
