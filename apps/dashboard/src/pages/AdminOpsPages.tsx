import { useCallback, useState } from "react";
import { getAudit, getSyncJobs } from "../api/client";
import type { SyncJob } from "../api/contract";
import { useResource } from "../useResource";
import {
  DataState,
  EmptyState,
  formatDate,
  NotConnected,
  PageHeading,
  Panel,
  RefreshButton,
  StatusPill,
} from "../ui";

const syncLabels: Record<SyncJob["status"], string> = {
  queued: "排隊中",
  running: "執行中",
  verifying: "核對中",
  succeeded: "完成",
  failed: "失敗",
  conflict: "衝突",
};

export function SyncPage() {
  const [resource, reload] = useResource(getSyncJobs);
  return (
    <>
      <PageHeading
        title="同步中心"
        description="顯示本地同步工作狀態。"
        aside={<RefreshButton onClick={reload} />}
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
        <EmptyState title="目前沒有同步工作" description="API 已回應，但沒有可顯示的工作紀錄。" />
      ) : (
        <div className="space-y-3">
          {resource.value.map((job) => (
            <Panel
              key={job.id}
              className="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6"
            >
              <div className="min-w-0">
                <p className="text-muted text-xs font-semibold tracking-wider uppercase">
                  {job.provider}
                </p>
                <h2 className="mt-1 truncate font-semibold">{job.target}</h2>
                {job.summary && <p className="text-muted mt-2 text-sm">{job.summary}</p>}
                <p className="text-muted mt-3 text-xs">{formatDate(job.updatedAt)}</p>
              </div>
              <StatusPill
                label={syncLabels[job.status]}
                tone={
                  job.status === "succeeded"
                    ? "good"
                    : job.status === "failed" || job.status === "conflict"
                      ? "bad"
                      : "warn"
                }
              />
            </Panel>
          ))}
        </div>
      )}
      <p className="text-muted mt-6 text-xs leading-6">
        手動重試、差異比對與供應商配額尚無對應 API，不會從前端推測或執行。
      </p>
    </>
  );
}

export function AuditPage() {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors.at(-1);
  const load = useCallback((signal: AbortSignal) => getAudit(cursor, signal), [cursor]);
  const [resource, reload] = useResource(load);
  const refresh = () => {
    if (cursors.length > 1) setCursors([undefined]);
    reload();
  };
  const page = cursors.length;
  const rows = resource.status === "ready" ? resource.value.slice(0, 50) : [];
  const hasMore = resource.status === "ready" && resource.value.length > 50;
  return (
    <>
      <PageHeading title="稽核紀錄" aside={<RefreshButton onClick={refresh} />} />
      {resource.status === "error" && resource.httpStatus === 404 ? (
        <NotConnected
          title="稽核 API 尚未接入"
          description="/api/v1/admin/audit 尚未提供資料。沒有可供展示的真實操作紀錄。"
        />
      ) : resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={refresh}
        />
      ) : resource.value.length === 0 ? (
        <EmptyState title="沒有稽核紀錄" description="API 已回應，目前沒有事件。" />
      ) : (
        <Panel className="overflow-x-auto">
          <table className="w-full min-w-[700px] border-collapse text-left text-sm">
            <caption className="sr-only">稽核事件列表</caption>
            <thead>
              <tr className="text-muted border-b border-line text-xs">
                <th scope="col" className="px-6 py-4 font-medium">
                  時間
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  操作者
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  動作
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  目標
                </th>
                <th scope="col" className="px-6 py-4 font-medium">
                  結果
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((event) => (
                <tr key={event.id} className="border-b border-line last:border-0">
                  <td className="text-muted whitespace-nowrap px-6 py-5">
                    {formatDate(event.createdAt)}
                  </td>
                  <td className="px-6 py-5">
                    {event.actorName ?? event.actorId ?? "—"}
                    {event.actorName && event.actorId && (
                      <span className="text-muted mt-1 block font-mono text-xs" title="操作者 ID">
                        {event.actorId}
                      </span>
                    )}
                  </td>
                  <th scope="row" className="px-6 py-5 font-semibold">
                    {event.action}
                  </th>
                  <td className="text-muted px-6 py-5">
                    {event.targetType}
                    {event.targetId ? ` · ${event.targetId}` : ""}
                  </td>
                  <td className="px-6 py-5">
                    <StatusPill
                      label={event.outcome}
                      tone={
                        event.outcome === "success"
                          ? "good"
                          : event.outcome === "failure"
                            ? "bad"
                            : "neutral"
                      }
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      )}
      {resource.status === "ready" && (page > 1 || hasMore) && (
        <nav className="mt-5 flex items-center gap-5 text-sm" aria-label="稽核紀錄分頁">
          {page > 1 && (
            <button
              type="button"
              className="font-semibold underline underline-offset-4"
              onClick={() => {
                setCursors(cursors.slice(0, -1));
                reload();
              }}
            >
              上一頁
            </button>
          )}
          <span className="text-muted">第 {page} 頁</span>
          {hasMore && (
            <button
              type="button"
              className="font-semibold underline underline-offset-4"
              onClick={() => {
                const last = rows.at(-1);
                if (!last) return;
                setCursors([...cursors, last.id]);
                reload();
              }}
            >
              下一頁
            </button>
          )}
        </nav>
      )}
    </>
  );
}

export function InfraPage() {
  return (
    <>
      <PageHeading title="基礎設施" />
      <NotConnected
        title="基礎設施尚未連接"
        description="網域、Tunnel、供應商與本地代理目前沒有可顯示的資料來源。"
      />
    </>
  );
}

export function StatusPage() {
  return (
    <>
      <PageHeading title="服務狀態" />
      <NotConnected
        title="狀態來源尚未配置"
        description="尚無服務健康、憑證或備份檢查資料；無法判定系統狀態。"
      />
    </>
  );
}
