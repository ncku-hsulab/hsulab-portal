import { Activity } from "lucide-react";
import { getSyncJobs } from "@/api/client";
import type { SyncJob } from "@/api/contract";
import { CardItem } from "@/components/filter-tabs";
import {
  DataState,
  EmptyState,
  NotConnected,
  PageHeader,
  RefreshButton,
} from "@/components/page-layout";
import { StatusBadge, type Tone } from "@/components/status-badge";
import { useResource } from "@/hooks/use-resource";
import { formatDate } from "@/lib/format-date";

const syncLabels: Record<SyncJob["status"], string> = {
  queued: "排隊中",
  running: "執行中",
  verifying: "核對中",
  succeeded: "完成",
  failed: "失敗",
  conflict: "衝突",
};

function tone(status: SyncJob["status"]): Tone {
  if (status === "succeeded") return "good";
  if (status === "failed" || status === "conflict") return "bad";
  return "warn";
}

/** Local sync jobs; this page never calls providers itself. */
export function SyncPage() {
  const [resource, reload] = useResource(getSyncJobs);
  return (
    <>
      <PageHeader
        eyebrow="管理"
        title="同步中心"
        description="顯示本地同步工作狀態。"
        actions={<RefreshButton onClick={reload} />}
      />
      {resource.status === "error" && resource.httpStatus === 404 ? (
        <NotConnected
          title="同步工作 API 尚未接入"
          description="/api/v1/admin/sync-jobs 尚未提供資料。此頁沒有直接查詢 GitHub、Cloudflare 或其他供應商。"
        />
      ) : resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : resource.value.length === 0 ? (
        <EmptyState
          icon={<Activity />}
          title="目前沒有同步工作"
          description="API 已回應，但沒有可顯示的工作紀錄。"
        />
      ) : (
        <ul className="grid gap-2">
          {resource.value.map((job, index) => (
            <CardItem key={job.id} index={index}>
              <article className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-soft sm:flex-row sm:items-center sm:justify-between sm:p-5">
                <div className="min-w-0">
                  <p className="font-mono text-[11px] tracking-wider text-muted-foreground uppercase">
                    {job.provider}
                  </p>
                  <h2 className="mt-1 truncate font-semibold">{job.target}</h2>
                  {job.summary && (
                    <p className="mt-1 text-sm text-muted-foreground">{job.summary}</p>
                  )}
                  <p className="mt-2 text-xs text-muted-foreground">{formatDate(job.updatedAt)}</p>
                </div>
                <StatusBadge label={syncLabels[job.status]} tone={tone(job.status)} />
              </article>
            </CardItem>
          ))}
        </ul>
      )}
      <p className="mt-6 text-xs leading-6 text-muted-foreground">
        手動重試、差異比對與供應商配額尚無對應 API，不會從前端推測或執行。
      </p>
    </>
  );
}
