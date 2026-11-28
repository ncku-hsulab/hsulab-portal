import { ArrowRight, Bot, Check, SquareTerminal } from "lucide-react";
import { toast } from "sonner";
import { useState, type FormEvent } from "react";
import { getSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { Segmented, segmentedPanelId } from "@/components/segmented";
import { Group } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/features/nas/copy-button";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import type { RoutePath } from "@/app/routes";
import { AGENT_PROMPT } from "./agent-prompt";

const REPO = "https://github.com/ncku-hsulab/hsulab-cli";
const RAW = "https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main";

type Platform = "unix" | "windows";
const install: Record<Platform, string> = {
  unix: `curl -fsSL ${RAW}/install.sh | sh`,
  windows: `irm ${RAW}/install.ps1 | iex`,
};

/** The code the CLI prints, e.g. WDJB-MJHT; the device page checks it again. */
const CODE = /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/;
const normalizeCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9-]/g, "");

/** Sessions created by approving the CLI are labelled by Portal itself (cliSessionLabel). */
const isCliSession = (session: AccountSession) => /^HsuLab CLI(?: \(.*\))?$/.test(session.device);

function Command({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-center gap-2 rounded-2xl bg-muted py-1.5 pr-1.5 pl-4">
      <code className="min-w-0 flex-1 py-1.5 font-mono text-[13px] leading-relaxed break-all whitespace-pre-wrap">
        {value}
      </code>
      <CopyButton value={value} label={label} />
    </div>
  );
}

/** One button that copies the agent prompt; a check confirms for a moment. */
function AgentPromptButton() {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      className="h-11 rounded-full px-5"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(AGENT_PROMPT);
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        } catch {
          toast.error("無法存取剪貼簿，請從說明文件複製。");
        }
      }}
    >
      {copied ? <Check aria-hidden /> : <Bot aria-hidden />}
      {copied ? "已複製提示詞" : "複製給 AI agent 的提示詞"}
    </Button>
  );
}

/** Installing and signing in to the hsulab CLI, entering its code, and its current sign-ins. */
export function CliPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const [platform, setPlatform] = useState<Platform>(() =>
    typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent) ? "windows" : "unix",
  );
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
    // The device page is served by the sign-in service; it asks to approve with the request's
    // device name and address before anything is granted.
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
      setError(errorMessage(failure, "暫時無法登出這個裝置。"));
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
        title="命令列工具"
        description="用 hsulab 在終端機撰寫網站內容、公開服務與管理應用。權限與你在網頁上的相同，也適合交給程式代理使用。"
        actions={
          <Button asChild variant="ghost" className="rounded-full">
            <a href={REPO} target="_blank" rel="noopener noreferrer">
              說明文件
              <ArrowRight aria-hidden />
            </a>
          </Button>
        }
      />

      <Group title="交給 AI agent">
        <p className="mb-3 px-1 text-sm text-pretty text-muted-foreground">
          把提示詞貼給 Claude Code、Codex 等程式代理，接著寫下你的任務。它會自行安裝
          hsulab、閱讀內建的使用指南（
          <code className="font-mono">hsulab agent guide</code>
          ），並請你親自登入；發布、刪除或變更權限前會先問你。
        </p>
        <AgentPromptButton />
        <p className="mt-3 px-1 text-[13px] text-pretty text-muted-foreground">
          常用 Claude Code？執行 <code className="font-mono">hsulab agent skill install</code>{" "}
          安裝技能，之後不必再貼提示詞。
        </p>
      </Group>

      <Group title="安裝">
        <Segmented
          label="作業系統"
          kind="tabs"
          id="cli-install"
          value={platform}
          onChange={setPlatform}
          options={[
            { value: "unix", label: "macOS／Linux" },
            { value: "windows", label: "Windows" },
          ]}
          className="mb-3"
        />
        <div
          role="tabpanel"
          id={segmentedPanelId("cli-install", platform)}
          aria-label={platform === "windows" ? "Windows（PowerShell）" : "macOS／Linux"}
        >
          <Command value={install[platform]} label="安裝指令" />
        </div>
        <p className="mt-2 px-1 text-[13px] text-pretty text-muted-foreground">
          安裝前會核對發佈檔的校驗碼與簽章。之後用 <code className="font-mono">hsulab update</code>{" "}
          更新，不會自動安裝。
        </p>
      </Group>

      <Group title="登入">
        <Command value="hsulab auth login" label="登入指令" />
        <p className="mt-2 px-1 text-[13px] text-pretty text-muted-foreground">
          會開啟瀏覽器請你核准。在 SSH 或沒有瀏覽器的機器上，加上{" "}
          <code className="font-mono">--device</code>，終端機會顯示一組代碼，在下方輸入即可。
        </p>
      </Group>

      <Group title="輸入代碼">
        <form onSubmit={submitCode} className="flex gap-2" noValidate>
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
            inputMode="text"
            aria-invalid={Boolean(codeError)}
            aria-describedby={codeError ? "cli-code-error" : undefined}
            className="h-11 max-w-56 rounded-full px-4 font-mono tracking-[0.2em]"
          />
          <Button type="submit" className="h-11 rounded-full px-5">
            繼續
          </Button>
        </form>
        {codeError ? (
          <p id="cli-code-error" className="mt-2 px-1 text-[13px] text-destructive">
            {codeError}
          </p>
        ) : (
          <p className="mt-2 px-1 text-[13px] text-pretty text-muted-foreground">
            下一步會顯示要求登入的裝置名稱與來源。只在你自己啟動登入時核准。
          </p>
        )}
      </Group>

      <Group title="已登入的命令列工具">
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
            rows={1}
          />
        ) : cliSessions.length === 0 ? (
          <p className="px-1 text-sm text-muted-foreground">還沒有裝置以命令列工具登入。</p>
        ) : (
          <ul className="divide-y divide-border">
            {cliSessions.map((session) => (
              <li key={session.id} className="flex items-center gap-3.5 py-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                  <SquareTerminal className="size-[18px]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{session.device}</p>
                  <p className="truncate text-[13px] text-muted-foreground">
                    登入 {formatShortDate(session.createdAt)} · 到期{" "}
                    {formatShortDate(session.expiresAt)}
                    {session.ipAddress && ` · ${session.ipAddress}`}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setPending(session)}
                >
                  登出
                </Button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          onClick={() => goTo("/security/sessions")}
          className="mt-2 px-1 text-[13px] text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          查看所有登入裝置
        </button>
      </Group>

      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void signOut()}
        title="登出這個命令列工具？"
        description="該裝置上的 hsulab 會立即失效，需要重新執行 hsulab auth login。"
        confirmLabel="登出"
      />
    </>
  );
}
