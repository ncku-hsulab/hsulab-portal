import { RefreshCw } from "lucide-react";
import { useState } from "react";
import { refreshInventory } from "@/api/client";
import type { SyncJob, SyncOverview } from "@/api/contract";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import { errorMessage } from "@/lib/errors";
import { isActive, shownTone, sourceHealth } from "./model";

const names = { github: "GitHub", cloudflare: "Cloudflare" } as const;

/**
 * One source as a short group: target, mode, health, last and next sync, and a refresh row
 * whose result (queued, cooldown, error) reads in the group's footer.
 */
export function SourceLine({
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
  const footer = message ? (
    <span className={message.error ? "text-destructive" : undefined}>{message.text}</span>
  ) : health.problem ? (
    <span className={health.tone === "bad" ? "text-destructive" : undefined}>{health.problem}</span>
  ) : undefined;
  return (
    <>
      <Section label={`${name} 同步`} footer={footer}>
        <ValueRow
          label={source.target ?? "尚未指定帳號"}
          detail={[mode, ...health.timing].join(" · ")}
          trailing={<StatusText label={health.label} tone={shownTone(health.tone)} />}
        />
        {source.configured && (
          <ActionRow
            icon={RefreshCw}
            label={`從 ${name} 更新`}
            busy={sending || running}
            onClick={() => void refresh()}
          />
        )}
      </Section>
      <output className="sr-only">{message?.text}</output>
    </>
  );
}
