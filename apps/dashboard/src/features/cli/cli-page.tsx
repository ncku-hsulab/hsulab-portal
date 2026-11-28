import { ArrowUpRight, Check, SquareTerminal } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { getSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { Segmented, segmentedPanelId } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CopyButton } from "@/features/nas/copy-button";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import { AGENT_PROMPT } from "./agent-prompt";
import { LaunchTerminal, type TerminalLine } from "./launch-terminal";

const REPO = "https://github.com/ncku-hsulab/hsulab-cli";
const RAW = "https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main";

type Platform = "unix" | "windows";
const install: Record<Platform, string> = {
  unix: `curl -fsSL ${RAW}/install.sh | sh`,
  windows: `irm ${RAW}/install.ps1 | iex`,
};

const script: TerminalLine[] = [
  { kind: "command", text: install.unix },
  { kind: "output", text: "✓ 已核對校驗碼與簽章，安裝 hsulab", tone: "done" },
  { kind: "command", text: "hsulab auth login" },
  { kind: "output", text: "→ 在瀏覽器核准 HsuLab CLI…", tone: "muted" },
  { kind: "output", text: "✓ 已登入", tone: "done" },
  { kind: "command", text: "hsulab expose 3000 --subdomain notebook" },
  { kind: "output", text: "✓ 閘道可以連到這台機器的 3000 埠", tone: "done" },
  { kind: "output", text: "✓ 已公開 https://notebook.apps.hsulab.net", tone: "done" },
];

/** The code the CLI prints, e.g. WDJB-MJHT; the device page checks it again. */
const CODE = /^[A-Z0-9]{4}-?[A-Z0-9]{4}$/;
const normalizeCode = (value: string) => value.toUpperCase().replace(/[^A-Z0-9-]/g, "");

/** Sessions created by approving the CLI are labelled by Portal itself (cliSessionLabel). */
const isCliSession = (session: AccountSession) => /^HsuLab CLI(?: \(.*\))?$/.test(session.device);

/** The prompt without its trailing "My task:" line, which is shown with a placeholder. */
const promptBody = AGENT_PROMPT.replace(/\n?My task:\s*$/, "");

function Command({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex items-start gap-1 rounded-2xl bg-muted py-1 pr-1 pl-4">
      <code className="min-w-0 flex-1 py-2.5 font-mono text-[13px] leading-relaxed break-all whitespace-pre-wrap">
        {value}
      </code>
      <CopyButton value={value} label={label} />
    </div>
  );
}

/** A numbered step: hairline rule, large numeral, title, a line of text, then its command. */
function Step({ number, title, children }: { number: string; title: string; children: ReactNode }) {
  return (
    <li className="min-w-0 border-t border-foreground/15 pt-5">
      <p className="font-mono text-[28px] leading-none font-light text-muted-foreground/70 tabular-nums">
        {number}
      </p>
      <h2 className="mt-4 text-[17px] font-semibold">{title}</h2>
      <div className="mt-1.5 grid gap-3 text-sm text-pretty text-muted-foreground">{children}</div>
    </li>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return (
    <h2 className="mb-4 text-[13px] font-medium tracking-wide text-muted-foreground">{children}</h2>
  );
}

/** Installing, signing in and handing the CLI to an agent; then this account's CLI sign-ins. */
export function CliPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const [platform, setPlatform] = useState<Platform>(() =>
    typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent) ? "windows" : "unix",
  );
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [copied, setCopied] = useState(false);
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

  async function copyPrompt() {
    try {
      await navigator.clipboard.writeText(AGENT_PROMPT);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error("無法存取剪貼簿，請選取上方文字複製。");
    }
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
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="命令列工具"
        description="hsulab 把單一入口與實驗室網站帶進終端機：公開服務、撰寫內容、管理應用。權限與你在網頁上的相同。"
      />

      <LaunchTerminal
        script={script}
        summary="示範：安裝 hsulab、登入，然後把本機 3000 埠的服務公開成 notebook 網址。"
      />

      <ol className="mt-14 grid gap-10 lg:grid-cols-[1.35fr_1fr_1fr] lg:gap-8">
        <Step number="01" title="安裝">
          <p>會核對發佈檔的校驗碼與簽章。</p>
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
          />
          <div role="tabpanel" id={segmentedPanelId("cli-install", platform)}>
            <Command value={install[platform]} label="安裝指令" />
          </div>
        </Step>
        <Step number="02" title="登入">
          <p>瀏覽器會請你核准這台裝置，登入 30 天有效。</p>
          <Command value="hsulab auth login" label="登入指令" />
          <p className="text-[13px]">
            SSH 或沒有瀏覽器的機器，加上 <code className="font-mono">--device</code>
            ，再把終端機顯示的代碼填進下方。
          </p>
        </Step>
        <Step number="03" title="開始">
          <p>把這台機器上的服務公開成實驗室網址，閘道會先確認連得到。</p>
          <Command value="hsulab expose 3000" label="公開服務指令" />
          <p className="text-[13px]">
            之後用 <code className="font-mono">hsulab update</code> 更新。
          </p>
        </Step>
      </ol>

      <section className="mt-16">
        <SectionTitle>交給 AI agent</SectionTitle>
        <p className="max-w-2xl text-[15px] text-pretty">
          把這段提示詞貼給 Claude Code、Codex 等程式代理，最後寫下你的任務。它會安裝
          hsulab、讀內建的使用指南，請你親自登入；發布、刪除或改權限前都會先問你。
        </p>
        <div className="mt-5 rounded-[22px] bg-muted px-5 py-5 sm:px-7 sm:py-6 max-sm:-mx-4 max-sm:rounded-none">
          <pre className="font-mono text-[13px] leading-[1.75] break-words whitespace-pre-wrap text-foreground/85">
            {promptBody}
            {"\n\nMy task: "}
            <span className="rounded bg-[var(--marker)]/70 px-1.5 py-0.5 font-sans text-foreground">
              在這裡寫下你的任務
            </span>
          </pre>
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Button
            type="button"
            className="h-11 rounded-full px-6"
            onClick={() => void copyPrompt()}
          >
            {copied && <Check aria-hidden />}
            {copied ? "已複製" : "複製提示詞"}
          </Button>
          <p className="text-[13px] text-muted-foreground">
            常用 Claude Code？執行 <code className="font-mono">hsulab agent skill install</code>
            ，之後不必再貼。
          </p>
        </div>
      </section>

      <section className="mt-16">
        <SectionTitle>輸入裝置代碼</SectionTitle>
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
            aria-invalid={Boolean(codeError)}
            aria-describedby="cli-code-help"
            className="h-12 max-w-60 rounded-full border-transparent bg-muted px-5 text-center font-mono text-[17px] tracking-[0.25em] shadow-none"
          />
          <Button type="submit" variant="secondary" className="h-12 rounded-full px-6">
            繼續
          </Button>
        </form>
        <p
          id="cli-code-help"
          className={`mt-2.5 text-[13px] text-pretty ${codeError ? "text-destructive" : "text-muted-foreground"}`}
        >
          {codeError || "下一步會顯示要求登入的裝置與來源。只在你自己啟動登入時核准。"}
        </p>
      </section>

      <section className="mt-16">
        <SectionTitle>已登入的裝置</SectionTitle>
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
          <p className="text-sm text-muted-foreground">還沒有裝置以命令列工具登入。</p>
        ) : (
          <ul className="divide-y divide-border border-y border-border">
            {cliSessions.map((session) => (
              <li key={session.id} className="flex items-center gap-3.5 py-3.5">
                <SquareTerminal
                  className="size-[18px] shrink-0 text-muted-foreground"
                  aria-hidden
                />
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
      </section>

      <footer className="mt-16 mb-4 flex flex-wrap gap-x-6 gap-y-2 text-[13px] text-muted-foreground">
        <a
          href={REPO}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 hover:text-foreground"
        >
          說明文件
          <ArrowUpRight className="size-3.5" aria-hidden />
        </a>
        <button
          type="button"
          onClick={() => goTo("/security/sessions")}
          className="hover:text-foreground"
        >
          所有登入裝置
        </button>
      </footer>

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
    </div>
  );
}
