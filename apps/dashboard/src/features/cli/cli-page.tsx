import { ArrowUpRight, BookOpen, Braces, Check, Copy, FileText, ListTree } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { getWebsiteApiBase } from "@/api/client";
import { InsetSelect } from "@/components/choice-rows";
import { EditSheet } from "@/components/edit-sheet";
import { ActionRow, CopyRow, FieldRow, NavigationRow, RowIcon, Section } from "@/components/list";
import { cn } from "@/lib/utils";
import { useResource } from "@/hooks/use-resource";
import { AGENT_PROMPT } from "./agent-prompt";
import { capabilities } from "./capabilities";
import { install, type Platform } from "./session";
import { DocLink } from "@/features/docs/doc-link";

const REPO = "https://github.com/ncku-hsulab/hsulab-cli";
const COMMANDS = `${REPO}/blob/main/docs/commands/hsulab.md`;

const noSubscribe = () => () => {};
const websiteApiKey = ["cli-config", "website-api-base"] as const;

/** The prompt without its trailing "My task:" line, which the sheet shows with a placeholder. */
const promptBody = AGENT_PROMPT.replace(/\n?My task:\s*$/, "").trimEnd();

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    toast.error("無法存取剪貼簿，請手動複製。");
    return false;
  }
}

/** One command as a row: the text wraps instead of scrolling; copied in one tap. */
function CommandRow({ command, label }: { command: string; label: string }) {
  return (
    <CopyRow
      label={label}
      value={command}
      display={
        <span className="whitespace-pre-wrap">
          <span aria-hidden className="mr-[1ch] text-muted-foreground select-none">
            $
          </span>
          {command}
        </span>
      }
    />
  );
}

/** The prompt itself, read in a sheet; the placeholder after 「My task:」 is not copied. */
function PromptSheet({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title="提示詞"
      info="英文，貼給 agent 後在最後寫下任務。"
      submitLabel="複製"
      onSubmit={() =>
        void copyText(AGENT_PROMPT).then((done) => {
          if (!done) return;
          toast.success("已複製提示詞");
          onOpenChange(false);
        })
      }
    >
      <pre className="m-0 rounded-2xl bg-card px-4 py-4 font-mono text-[12.5px] leading-[1.75] break-words whitespace-pre-wrap text-foreground/85">
        {promptBody}
        {"\n\nMy task: "}
        <span className="rounded bg-marker/70 px-1.5 py-0.5 font-sans text-foreground select-none">
          在這裡寫下你的任務
        </span>
      </pre>
    </EditSheet>
  );
}

const external = <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />;

/** An example command inside a card: wraps, copies in one tap, confirms with a check. */
function CommandChip({ command }: { command: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const Mark = copied ? Check : Copy;
  return (
    <button
      type="button"
      onClick={() => void copyText(command).then(setCopied)}
      aria-label={copied ? `已複製 ${command}` : `複製 ${command}`}
      className="mt-3 flex w-full min-w-0 items-start gap-2 rounded-lg bg-muted/60 px-3 py-2 text-left font-mono text-[12.5px] text-foreground/85 transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
    >
      <span className="min-w-0 flex-1 [overflow-wrap:anywhere] whitespace-pre-wrap">
        <span aria-hidden className="mr-[1ch] text-muted-foreground select-none">
          $
        </span>
        {command}
      </span>
      <Mark
        className={cn("mt-0.5 size-3.5 shrink-0", copied ? "text-success" : "opacity-60")}
        aria-hidden
      />
    </button>
  );
}

/**
 * hsulab-cli (2026-12-04): install and sign in, then what the CLI can do (a name, one line and
 * one example each), then the full docs. The page says what it is for; flags and formats are
 * the docs' and the agents' (`hsulab agent guide`).
 */
export function CliPage() {
  const [websiteApi] = useResource(getWebsiteApiBase, websiteApiKey);
  const [chosenPlatform, setPlatform] = useState<Platform | null>(null);
  const [promptOpen, setPromptOpen] = useState(false);
  const detected = useSyncExternalStore(
    noSubscribe,
    () => (/Windows/.test(navigator.userAgent) ? "windows" : "unix"),
    () => "unix" as const,
  );
  const platform = chosenPlatform ?? detected;

  // The section is wide for 裝置's two columns; this page keeps the usual column.
  return (
    <div className="max-w-3xl">
      <Section
        caption="安裝與登入"
        info={
          <>
            安裝最新版本，之後用 hsulab update
            更新；安裝時會核對校驗碼與簽章。登入會在瀏覽器核准這台電腦，30 天有效；沒有瀏覽器時加上
            --device。 <DocLink topic="cli" variant="info" />
          </>
        }
      >
        <FieldRow id="cli-platform" label="系統">
          <InsetSelect
            id="cli-platform"
            value={platform}
            onChange={(event) => setPlatform(event.target.value as Platform)}
          >
            <option value="unix">{install.unix.label}</option>
            <option value="windows">{install.windows.label}</option>
          </InsetSelect>
        </FieldRow>
        <CommandRow command={install[platform].command} label="安裝" />
        <CommandRow command="hsulab auth login" label="登入" />
      </Section>

      <section aria-labelledby="cli-can" className="mb-7">
        <h2 id="cli-can" className="mb-2 px-4 text-[13px] text-muted-foreground">
          可以做什麼
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {capabilities.map(({ icon, name, line, example }) => (
            <li key={name} className="flex min-w-0 flex-col rounded-2xl bg-card p-4">
              <span className="flex items-center gap-3">
                <RowIcon icon={icon} />
                <span className="text-[15px] font-medium">{name}</span>
              </span>
              <span className="mt-2 text-[14px] text-muted-foreground">{line}</span>
              {example && <CommandChip command={example} />}
            </li>
          ))}
        </ul>
      </section>

      <Section caption="更多">
        <NavigationRow icon={BookOpen} title="完整說明" href={REPO} external trailing={external} />
        <NavigationRow
          icon={ListTree}
          title="指令參考"
          href={COMMANDS}
          external
          trailing={external}
        />
        <ActionRow
          icon={FileText}
          label="給 agent 的提示詞"
          chevron
          onClick={() => setPromptOpen(true)}
        />
        <NavigationRow
          icon={Braces}
          title="Portal API 文件"
          href="/api/docs"
          external
          trailing={external}
        />
        {websiteApi.status === "ready" && websiteApi.value ? (
          <NavigationRow
            icon={Braces}
            title="網站 API 文件"
            href={`${websiteApi.value}/docs`}
            external
            trailing={external}
          />
        ) : null}
      </Section>

      <PromptSheet open={promptOpen} onOpenChange={setPromptOpen} />
    </div>
  );
}
