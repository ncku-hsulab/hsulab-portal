import { Cloud, RefreshCw } from "lucide-react";
import { useState } from "react";
import { refreshInventory } from "@/api/client";
import type { SyncJob, SyncOverview } from "@/api/contract";
import { GitHubIcon } from "@/components/provider-icons";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { isActive, sourceHealth } from "./model";
import { StatusText } from "./status-text";

const names = { github: "GitHub", cloudflare: "Cloudflare" } as const;

/** One quiet row per provider: health, last and next sync, and a refresh button. */
export function SyncSources({
  overview,
  now,
  onQueued,
}: {
  overview: SyncOverview;
  now: number;
  onQueued: () => void;
}) {
  return (
    <ul aria-label="同步來源" className="-mx-4 sm:mx-0">
      {overview.sources.map((source) => (
        <SourceRow
          key={source.provider}
          source={source}
          overview={overview}
          now={now}
          onQueued={onQueued}
        />
      ))}
    </ul>
  );
}

function SourceRow({
  source,
  overview,
  now,
  onQueued,
}: {
  source: SyncOverview["sources"][number];
  overview: SyncOverview;
  now: number;
  onQueued: () => void;
}) {
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const health = sourceHealth(source, overview.jobs, overview.intervalMinutes, now);
  const running = overview.jobs.some(
    (job: SyncJob) => job.provider === source.provider && isActive(job) && !job.errorCode,
  );
  const name = names[source.provider];
  const Icon = source.provider === "github" ? GitHubIcon : Cloud;
  async function refresh() {
    setSending(true);
    setMessage(null);
    try {
      await refreshInventory(source.provider);
      setMessage({ text: "已排入更新，完成後會自動顯示。", error: false });
      onQueued();
    } catch (error) {
      setMessage({ text: errorMessage(error, "無法開始更新，請稍後再試。"), error: true });
    } finally {
      setSending(false);
    }
  }
  const mode =
    source.provider === "github" && source.mode === "membership" ? "同步成員資格" : "唯讀";
  return (
    <li className="relative flex items-start gap-3.5 px-4 py-3.5 before:absolute before:inset-x-4 before:top-0 before:h-px before:bg-border/70 first:before:hidden sm:px-0 sm:before:inset-x-0">
      <Icon className="mt-0.5 size-[18px] shrink-0 text-foreground/80" aria-hidden />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="text-[15px] font-medium">{name}</h2>
          <span className="min-w-0 truncate text-[12.5px] text-muted-foreground">
            {source.target ?? "尚未指定帳號"} · {mode}
          </span>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted-foreground">
          <StatusText label={health.label} tone={health.tone} />
          {health.timing.map((part) => (
            <span key={part} className="before:mr-2 before:content-['·']">
              {part}
            </span>
          ))}
        </p>
        {health.problem && (
          <p
            className={cn(
              "mt-1 text-[13px] text-pretty",
              health.tone === "bad" ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {health.problem}
          </p>
        )}
        <output
          className={cn(
            "block text-[13px] text-pretty empty:hidden",
            message?.error ? "mt-1 text-destructive" : "mt-1 text-muted-foreground",
          )}
        >
          {message?.text}
        </output>
      </div>
      {source.configured && (
        <Button
          variant="ghost"
          size="icon"
          className="-mt-1.5 -mr-2 rounded-full text-muted-foreground hover:text-foreground"
          disabled={sending || running}
          aria-label={`從 ${name} 更新`}
          title={`從 ${name} 更新`}
          onClick={() => void refresh()}
        >
          <RefreshCw
            className={cn(
              "size-4",
              (sending || running) && "animate-spin motion-reduce:animate-none",
            )}
            aria-hidden
          />
        </Button>
      )}
    </li>
  );
}
