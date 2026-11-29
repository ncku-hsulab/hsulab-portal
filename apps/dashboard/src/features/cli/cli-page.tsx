import { ArrowUpRight, BookOpen, Braces, Check, Copy, FileText, ListTree } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { getWebsiteApiBase } from "@/api/client";
import { InsetSelect } from "@/components/choice-rows";
import { EditSheet } from "@/components/edit-sheet";
import { FieldRow, InsetGroup, Row } from "@/components/inset-group";
import { CopyButton } from "@/features/nas/copy-button";
import { useResource } from "@/hooks/use-resource";
import { AGENT_PROMPT } from "./agent-prompt";
import { CLI_VERSION, install, type Platform } from "./session";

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
    <li className="pl-4">
      <div className="flex min-h-12 items-center gap-2 pr-2 [li+li_&]:border-t [li+li_&]:border-border/80">
        <code className="min-w-0 flex-1 py-2.5 font-mono text-[13px] leading-6 break-all whitespace-pre-wrap">
          <span aria-hidden className="mr-[1ch] text-muted-foreground select-none">
            $
          </span>
          {command}
        </code>
        <CopyButton value={command} label={label} />
      </div>
    </li>
  );
}

/** 「複製提示詞」 as an action row; a check confirms for a moment. */
function CopyPromptRow() {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1800);
    return () => clearTimeout(timer);
  }, [copied]);
  return (
    <Row
      icon={copied ? Check : Copy}
      action
      label={<span aria-live="polite">{copied ? "已複製" : "複製提示詞"}</span>}
      onClick={() => void copyText(AGENT_PROMPT).then(setCopied)}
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

/**
 * hsulab-cli › 安裝與登入 (docs/UI-PATTERNS.md §1b): grouped rows, one command each, copied in
 * one tap; the why sits behind each group's ⓘ.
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

  return (
    <>
      <InsetGroup
        caption="安裝"
        info="之後用 hsulab update 更新；安裝時會核對校驗碼與簽章。"
        footnote={`最新版本 ${CLI_VERSION}`}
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
        <CommandRow command={install[platform].command} label="安裝指令" />
      </InsetGroup>

      <InsetGroup
        caption="登入"
        info="在瀏覽器核准這台電腦，30 天有效。沒有瀏覽器時加上 --device，再到「裝置」輸入代碼。"
      >
        <CommandRow command="hsulab auth login" label="登入指令" />
      </InsetGroup>

      <InsetGroup
        caption="公開服務"
        info="把本機服務公開成實驗室網址。用 --subdomain 指定網址，--access 決定誰能開啟。"
      >
        <CommandRow command="hsulab expose 3000" label="公開服務指令" />
      </InsetGroup>

      <InsetGroup
        caption="AI agent"
        info="貼上提示詞，寫下任務。或安裝 skill，之後不用再貼；Codex 請加上 --target codex。發布或刪除前，agent 會先問你。"
        footnote="適用於 Claude Code、Codex、Cursor。"
      >
        <CopyPromptRow />
        <Row icon={FileText} label="提示詞" chevron onClick={() => setPromptOpen(true)} />
        <CommandRow command="hsulab agent skill install" label="安裝 skill 指令" />
      </InsetGroup>

      <InsetGroup caption="更多">
        <Row icon={BookOpen} label="說明文件" href={REPO} external trailing={external} />
        <Row icon={ListTree} label="指令參考" href={COMMANDS} external trailing={external} />
        <Row icon={Braces} label="Portal API 文件" href="/api/docs" external trailing={external} />
        {websiteApi.status === "ready" && websiteApi.value ? (
          <Row
            icon={Braces}
            label="網站 API 文件"
            href={`${websiteApi.value}/docs`}
            external
            trailing={external}
          />
        ) : null}
      </InsetGroup>

      <PromptSheet open={promptOpen} onOpenChange={setPromptOpen} />
    </>
  );
}
