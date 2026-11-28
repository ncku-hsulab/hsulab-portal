import {
  ArrowDown,
  ArrowUpRight,
  Bot,
  Check,
  ChevronRight,
  Copy,
  Globe,
  SquareTerminal,
} from "lucide-react";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import type { RoutePath } from "@/app/routes";
import { CopyButton } from "@/features/nas/copy-button";
import { cn } from "@/lib/utils";
import { AGENT_PROMPT } from "./agent-prompt";
import { AgentPromptSheet } from "./agent-prompt-sheet";
import { CLI_VERSION, install, sessionFor, type Platform } from "./session";
import { StepTerminal, TerminalSnippet } from "./step-terminal";
import { useActiveStep } from "./use-active-step";

const REPO = "https://github.com/ncku-hsulab/hsulab-cli";
const COMMANDS = `${REPO}/blob/main/docs/commands/hsulab.md`;

/** The two columns shared by the steps, the agent section and the device section. */
const columns = "2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] 2xl:gap-x-24";

const stepLabels = ["01 安裝", "02 登入", "03 開始", "04 交給 AI agent"];

const noSubscribe = () => () => {};

function scrollToId(id: string) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ behavior: reduce ? "auto" : "smooth" });
}

/** A pill button whose label flips to 已複製 for a moment after copying. */
function CopyPill({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2400);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
        } catch {
          toast.error("無法存取剪貼簿，請手動複製。");
        }
      }}
      className="inline-flex h-11 items-center gap-2 rounded-full bg-primary px-6 text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none"
    >
      {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      <span aria-live="polite">{copied ? "已複製" : label}</span>
    </button>
  );
}

/** One command on a quiet fill, copied in one tap; long ones wrap instead of scrolling. */
function Command({ value, label }: { value: string; label: string }) {
  return (
    <div className="flex min-w-0 items-start gap-1 rounded-xl bg-muted py-1 pr-1 pl-4">
      <code className="min-w-0 flex-1 py-2 font-mono text-[13px] leading-6 break-all whitespace-pre-wrap">
        <span aria-hidden className="mr-[1ch] text-muted-foreground select-none">
          $
        </span>
        {value}
      </code>
      <CopyButton value={value} label={label} className="hover:bg-background" />
    </div>
  );
}

function Code({ children }: { children: ReactNode }) {
  return (
    <code className="rounded-md bg-muted px-1.5 py-0.5 font-mono text-[0.9em] [overflow-wrap:anywhere]">
      {children}
    </code>
  );
}

function JumpLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <a
      href={`#${to}`}
      onClick={(event) => {
        event.preventDefault();
        scrollToId(to);
      }}
      className="font-medium text-primary underline decoration-primary/30 underline-offset-4 transition-colors hover:decoration-primary"
    >
      {children}
    </a>
  );
}

function SectionHeading({ id, children }: { id: string; children: ReactNode }) {
  return (
    <h2 id={id} className="text-[26px] leading-tight font-semibold tracking-tight lg:text-[32px]">
      {children}
    </h2>
  );
}

/** One step: numeral and marker, title, a line or two, its command, then one extra line. */
function Step({
  index,
  active,
  title,
  lede,
  lead,
  command,
  commandLabel,
  extra,
  register,
  children,
}: {
  index: number;
  active: number;
  title: string;
  lede: ReactNode;
  /** Shown before the command, e.g. the platform switch. */
  lead?: ReactNode;
  command: string;
  commandLabel: string;
  extra?: ReactNode;
  register: (node: HTMLElement | null) => void;
  children: ReactNode;
}) {
  const on = active === index;
  return (
    <li
      ref={register}
      aria-labelledby={`cli-step-${index}`}
      className={cn(
        "min-w-0 transition-opacity duration-500 2xl:flex 2xl:min-h-[68vh] 2xl:items-center",
        active >= 0 && !on && "2xl:opacity-35 2xl:focus-within:opacity-100 2xl:hover:opacity-100",
      )}
    >
      <div className="w-full 2xl:max-w-[30rem]">
        <div className="flex items-center gap-3 font-mono text-[13px] text-muted-foreground tabular-nums">
          <span>{String(index + 1).padStart(2, "0")}</span>
          <span
            aria-hidden
            className={cn(
              "h-0.5 w-8 rounded-full bg-border transition-all duration-500",
              on && "2xl:w-14 2xl:bg-marker",
            )}
          />
        </div>
        <h3
          id={`cli-step-${index}`}
          className="mt-4 text-[24px] leading-tight font-semibold tracking-tight lg:text-[28px]"
        >
          {title}
        </h3>
        <p className="mt-3 max-w-xl text-[15px] leading-relaxed text-pretty text-muted-foreground">
          {lede}
        </p>
        {lead && <div className="mt-5">{lead}</div>}
        <div className="mt-6 2xl:hidden">{children}</div>
        <div className="mt-6 hidden 2xl:block">
          <Command value={command} label={commandLabel} />
        </div>
        <div className="mt-4 max-w-xl text-[13.5px] leading-relaxed text-pretty text-muted-foreground">
          {extra}
        </div>
      </div>
    </li>
  );
}

/** Installing, signing in and handing the CLI to an agent; then this account's CLI sign-ins. */
/** A row to a second-level page or an outside document. */
function MoreRow({
  title,
  note,
  href,
  onClick,
}: {
  title: string;
  note: string;
  href?: string;
  onClick?: () => void;
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{title}</span>
        <span className="mt-0.5 block truncate text-[13px] text-muted-foreground">{note}</span>
      </span>
      {href ? (
        <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      ) : (
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
          aria-hidden
        />
      )}
    </>
  );
  const row =
    "group flex min-h-16 w-full items-center gap-4 py-3 text-left transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 focus-visible:outline-none sm:px-2";
  return (
    <li>
      {href ? (
        <a href={href} target="_blank" rel="noopener noreferrer" className={row}>
          {body}
          <span className="sr-only">（新分頁）</span>
        </a>
      ) : (
        <button type="button" onClick={onClick} className={row}>
          {body}
        </button>
      )}
    </li>
  );
}

export function CliPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const [chosenPlatform, setPlatform] = useState<Platform | null>(null);
  const detected = useSyncExternalStore(
    noSubscribe,
    () => (/Windows/.test(navigator.userAgent) ? "windows" : "unix"),
    () => "unix" as const,
  );
  const platform = chosenPlatform ?? detected;
  const session = useMemo(() => sessionFor(platform), [platform]);
  const { active, register } = useActiveStep(4);

  return (
    <div className="overflow-x-clip">
      <header className="pt-4 pb-20 lg:pt-12 lg:pb-28">
        <button
          type="button"
          onClick={() => scrollToId("cli-agent")}
          className="inline-flex h-9 max-w-full items-center gap-2.5 rounded-full border border-border bg-background pr-4 pl-1.5 text-[13px] font-medium transition-colors hover:border-foreground/25 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <span aria-hidden className="flex -space-x-1.5">
            {[Bot, SquareTerminal, Globe].map((Icon, index) => (
              <span
                key={index}
                className="grid size-6 place-items-center rounded-full bg-primary text-primary-foreground ring-2 ring-background"
              >
                <Icon className="size-3" />
              </span>
            ))}
          </span>
          <span className="truncate">讓你的 AI agent 加入 HsuLab</span>
          <ArrowDown className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        </button>
        <h1 className="mt-8 text-[38px] leading-[1.08] font-semibold tracking-[-0.02em] text-balance sm:text-[48px] lg:text-[60px]">
          hsulab-cli
        </h1>
        <p className="mt-5 max-w-xl text-[16px] leading-relaxed text-pretty text-muted-foreground lg:text-[17px]">
          在終端機公開服務、管理應用與路由，也能交給 AI agent。
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-5 gap-y-3">
          <CopyPill text={install[platform].command} label="複製安裝指令" />
          <p className="font-mono text-[12.5px] text-muted-foreground">
            hsulab {CLI_VERSION} · {install[platform].label}
          </p>
        </div>
      </header>

      <section aria-labelledby="cli-start">
        <h2 id="cli-start" className="sr-only">
          開始使用
        </h2>
        <div className={cn("grid", columns)}>
          <ol className="grid gap-20 2xl:gap-0">
            <Step
              index={0}
              active={active}
              register={register(0)}
              title="安裝"
              lede={
                <>
                  一行安裝，之後用 <Code>hsulab update</Code> 更新。
                </>
              }
              command={install[platform].command}
              commandLabel="安裝指令"
            >
              <TerminalSnippet
                lines={session[0]!}
                copy={install[platform].command}
                tabs={[
                  { value: "unix", label: install.unix.label },
                  { value: "windows", label: install.windows.label },
                ]}
                tab={platform}
                onTab={(value) => setPlatform(value as Platform)}
              />
            </Step>
            <Step
              index={1}
              active={active}
              register={register(1)}
              title="登入"
              lede="在瀏覽器核准這台電腦，30 天有效。"
              command="hsulab auth login"
              commandLabel="登入指令"
              extra={
                <>
                  沒有瀏覽器時加上 <Code>--device</Code>，再到
                  <button
                    type="button"
                    onClick={() => goTo("/cli/devices")}
                    className="mx-0.5 font-medium text-primary underline decoration-primary/30 underline-offset-4 hover:decoration-primary"
                  >
                    裝置
                  </button>
                  輸入代碼。
                </>
              }
            >
              <TerminalSnippet lines={session[1]!} copy="hsulab auth login" />
            </Step>
            <Step
              index={2}
              active={active}
              register={register(2)}
              title="開始"
              lede="把本機服務公開成實驗室網址。"
              command="hsulab expose 3000"
              commandLabel="公開服務指令"
              extra={
                <>
                  用 <Code>--subdomain</Code> 指定網址，<Code>--access</Code> 決定誰能開啟。
                </>
              }
            >
              <TerminalSnippet lines={session[2]!} copy="hsulab expose 3000" />
            </Step>
            <Step
              index={3}
              active={active}
              register={register(3)}
              title="交給 AI agent"
              lede="貼上提示詞，寫下任務。"
              command="hsulab agent guide"
              commandLabel="使用指南指令"
              extra={<JumpLink to="cli-agent">看提示詞</JumpLink>}
            >
              <TerminalSnippet lines={session[3]!} copy="hsulab agent guide" />
            </Step>
          </ol>
          <div className="hidden pt-[max(0px,calc(34vh-14.5rem))] 2xl:block">
            <div className="sticky top-[max(6rem,calc(50vh-14.5rem))]">
              <StepTerminal
                steps={session}
                active={active}
                labels={stepLabels}
                summary="終端機示範：安裝、登入、公開本機服務，最後由 agent 讀取使用指南。"
              />
            </div>
          </div>
        </div>
      </section>

      <section
        id="cli-agent"
        aria-labelledby="cli-agent-title"
        className={cn("grid scroll-mt-24 gap-12 pt-28 2xl:items-center lg:pt-36", columns)}
      >
        <div className="max-w-xl">
          <SectionHeading id="cli-agent-title">交給 AI agent</SectionHeading>
          <p className="mt-3 text-[15px] leading-relaxed text-pretty text-muted-foreground">
            貼給 agent，在最後寫下任務。發布或刪除前，它會先問你。
          </p>
          <div className="mt-8">
            <CopyPill text={AGENT_PROMPT} label="複製提示詞" />
          </div>
          <div className="mt-8 flex flex-wrap items-center gap-2">
            <span className="mr-1 text-[13px] text-muted-foreground">適用於</span>
            {["Claude Code", "Codex", "Cursor"].map((agent) => (
              <span
                key={agent}
                className="inline-flex h-7 items-center rounded-full bg-muted px-3 text-[12.5px] font-medium"
              >
                {agent}
              </span>
            ))}
          </div>
          <p className="mt-4 text-[13.5px] leading-relaxed text-pretty text-muted-foreground">
            或執行 <Code>hsulab agent skill install</Code>，之後不用再貼（Codex 加上{" "}
            <Code>--target codex</Code>）。
          </p>
        </div>
        <AgentPromptSheet />
      </section>

      <nav aria-labelledby="cli-more" className="mt-28 lg:mt-36">
        <h2
          id="cli-more"
          className="mb-3 text-[13px] font-medium tracking-wide text-muted-foreground"
        >
          更多
        </h2>
        <ul className="divide-y divide-border border-y border-border">
          <MoreRow
            title="裝置"
            note="輸入代碼登入，或登出用過的電腦"
            onClick={() => goTo("/cli/devices")}
          />
          <MoreRow title="說明文件" note="安裝、登入與每個指令的說明" href={REPO} />
          <MoreRow title="指令參考" note="由程式產生的完整指令清單" href={COMMANDS} />
        </ul>
      </nav>
    </div>
  );
}
