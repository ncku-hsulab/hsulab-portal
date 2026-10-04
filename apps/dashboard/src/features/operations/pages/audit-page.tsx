import { ChevronLeft, ChevronRight, ClipboardList } from "lucide-react";
import { useCallback, useState } from "react";
import { getAudit } from "@/api/client";
import { Card, DataState, EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { queryClient } from "@/lib/query-client";
import { formatDate } from "@/lib/format-date";

/** Audit events, 50 per page, paged backwards by cursor. */
export function AuditPage() {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const cursor = cursors.at(-1);
  const load = useCallback((signal: AbortSignal) => getAudit(cursor, signal), [cursor]);
  const [resource, reload] = useResource(load, ["admin", "audit", cursor ?? null], true);
  const refresh = () => {
    if (cursors.length > 1) {
      void queryClient.invalidateQueries({ queryKey: ["admin", "audit", null] });
      setCursors([undefined]);
    } else reload();
  };
  const page = cursors.length;
  const rows = resource.status === "ready" ? resource.value.slice(0, 50) : [];
  const hasMore = resource.status === "ready" && resource.value.length > 50;
  return (
    <>
      <PageHeader title="稽核紀錄" actions={<RefreshButton onClick={refresh} />} />
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={refresh}
        />
      ) : resource.value.length === 0 ? (
        <EmptyState
          icon={<ClipboardList />}
          title="沒有稽核紀錄"
          description="登入與管理操作會記錄在這裡。"
        />
      ) : (
        <Card className="overflow-hidden">
          {/* Focusable so keyboard users can scroll the wide table sideways. */}
          <section
            aria-busy={resource.refreshing}
            className="overflow-x-auto"
            aria-label="稽核事件，可橫向捲動"
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard scrolling
            tabIndex={0}
          >
            <table className="w-full min-w-[720px] border-collapse text-left text-sm">
              <caption className="sr-only">稽核事件列表</caption>
              <thead>
                <tr className="border-b border-border bg-muted/50 text-xs text-muted-foreground">
                  <th scope="col" className="px-5 py-3 font-medium">
                    時間
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    操作者
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    動作
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    目標
                  </th>
                  <th scope="col" className="px-5 py-3 font-medium">
                    結果
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((event) => (
                  <tr key={event.id} className="transition-colors hover:bg-muted/40">
                    <td className="px-5 py-3.5 whitespace-nowrap text-muted-foreground tabular-nums">
                      {formatDate(event.createdAt)}
                    </td>
                    <td className="px-5 py-3.5">
                      {event.actorName ?? event.actorId ?? "—"}
                      {event.actorName && event.actorId && (
                        <span
                          className="mt-0.5 block font-mono text-[11px] text-muted-foreground"
                          title="操作者 ID"
                        >
                          {event.actorId}
                        </span>
                      )}
                    </td>
                    <th scope="row" className="px-5 py-3.5 font-mono text-[13px] font-medium">
                      {event.action}
                    </th>
                    <td className="px-5 py-3.5 text-muted-foreground">
                      {event.targetType}
                      {event.targetId ? ` · ${event.targetId}` : ""}
                    </td>
                    <td className="px-5 py-3.5">
                      <StatusBadge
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
          </section>
        </Card>
      )}
      {resource.status === "ready" && (page > 1 || hasMore) && (
        <nav
          className="mt-5 flex items-center justify-center gap-3 text-sm"
          aria-label="稽核紀錄分頁"
        >
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={page <= 1 || (resource.status === "ready" && resource.refreshing)}
            onClick={() => {
              setCursors(cursors.slice(0, -1));
            }}
          >
            <ChevronLeft />
            上一頁
          </Button>
          <span className="text-muted-foreground tabular-nums">
            {resource.status === "ready" && resource.refreshing
              ? `載入第 ${page} 頁…`
              : `第 ${page} 頁`}
          </span>
          <Button
            variant="outline"
            size="sm"
            className="rounded-full"
            disabled={!hasMore || (resource.status === "ready" && resource.refreshing)}
            onClick={() => {
              const last = rows.at(-1);
              if (!last) return;
              setCursors([...cursors, last.id]);
            }}
          >
            下一頁
            <ChevronRight />
          </Button>
        </nav>
      )}
    </>
  );
}
