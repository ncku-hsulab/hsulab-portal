import { SquareTerminal } from "lucide-react";
import { useState, type FormEvent } from "react";
import { getSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { Input } from "@/components/ui/input";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";

/** The code the CLI prints, e.g. WDJB-MJHT; the device page checks it again. */
const CODE = /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/;
const normalizeCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9-]/g, "");

/** Sessions created by approving the CLI are labelled by Portal itself (cliSessionLabel). */
const isCliSession = (session: AccountSession) => /^HsuLab CLI(?: \(.*\))?$/.test(session.device);

const heading = "text-[13px] font-medium tracking-wide text-muted-foreground";

/** hsulab-cli › 裝置: approve a code from a machine without a browser, and sign machines out. */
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
    const value = normalizeCode(code.trim());
    if (!CODE.test(value)) {
      setCodeError("代碼是 8 個英數字，例如 WDJB-MJHT。");
      return;
    }
    const formatted = value.includes("-") ? value : `${value.slice(0, 4)}-${value.slice(4)}`;
    // The device page is served by the sign-in service; it shows the request's device name and
    // address before anything is granted.
    window.location.assign(`/device?user_code=${encodeURIComponent(formatted)}`);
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

  const cliSessions =
    sessions.status === "ready"
      ? sessions.value.filter(
          (session) => isCliSession(session) && Date.parse(session.expiresAt) > now,
        )
      : [];

  return (
    <>
      <PageHeader
        title="裝置"
        description="登入過 hsulab-cli 的電腦，以及沒有瀏覽器時的代碼登入。"
      />

      <section aria-labelledby="cli-code-title" className="rounded-[24px] bg-muted/70 p-5 sm:p-7">
        <h2 id="cli-code-title" className={heading}>
          輸入代碼
        </h2>
        <p className="mt-2 text-[14px] text-pretty text-muted-foreground">
          在那台電腦執行{" "}
          <code className="font-mono text-foreground">hsulab auth login --device</code>
          ，把顯示的代碼填在這裡。
        </p>
        <form onSubmit={submitCode} className="mt-5 flex flex-wrap gap-2" noValidate>
          <label htmlFor="cli-code" className="sr-only">
            CLI 顯示的代碼
          </label>
          <Input
            id="cli-code"
            value={code}
            onChange={(event) => {
              setCode(normalizeCode(event.target.value));
              setCodeError("");
            }}
            placeholder="XXXX-XXXX"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={9}
            aria-invalid={Boolean(codeError)}
            aria-describedby="cli-code-help"
            className="h-12 w-56 min-w-0 rounded-full border-transparent bg-background px-5 text-center font-mono text-[18px] tracking-[0.25em] shadow-none"
          />
          <button
            type="submit"
            className="h-12 shrink-0 rounded-full bg-primary px-7 text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none"
          >
            繼續
          </button>
        </form>
        <p
          id="cli-code-help"
          className={cn(
            "mt-3 text-[13px] text-pretty",
            codeError ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {codeError || "下一步會顯示是哪台電腦要求登入。"}
        </p>
      </section>

      <section aria-labelledby="cli-sessions-title" className="mt-10">
        <h2 id="cli-sessions-title" className={cn(heading, "mb-3 px-1")}>
          已登入的電腦
        </h2>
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
        ) : cliSessions.length === 0 ? (
          <p className="px-1 text-[14px] text-muted-foreground">還沒有電腦登入 hsulab-cli。</p>
        ) : (
          <ul className="divide-y divide-border">
            {cliSessions.map((session) => (
              <li key={session.id} className="flex items-center gap-3.5 py-3.5">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                  <SquareTerminal className="size-[17px]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[15px] font-medium">{session.device}</p>
                  <p className="mt-0.5 truncate font-mono text-[12.5px] text-muted-foreground">
                    {formatShortDate(session.createdAt)} 登入 · {formatShortDate(session.expiresAt)}{" "}
                    到期
                    {session.ipAddress && ` · ${session.ipAddress}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPending(session)}
                  className="h-9 shrink-0 rounded-full px-4 text-[13.5px] font-medium text-destructive transition-colors hover:bg-destructive/10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  登出
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 px-1 text-[13px] text-muted-foreground">
          登出後，那台電腦的 hsulab 立即失效。
        </p>
      </section>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void signOut()}
        title="登出這台電腦？"
        description="那台電腦的 hsulab 會立即失效，需要重新執行 hsulab auth login。"
        confirmLabel="登出"
      />
    </>
  );
}
