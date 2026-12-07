import { useContentSwap } from "@ncku-hsulab/ui/loading";
import { ClipboardList } from "lucide-react";
import type { AuditFilters } from "@/api/client";
import { AutoLoadRow } from "@ncku-hsulab/ui/auto-load-row";
import { EmptyState, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { sectionSurface } from "@ncku-hsulab/ui/list";
import { useCursorList } from "@/hooks/use-cursor-list";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { auditActionLabel } from "@/lib/audit-labels";
import { auditQueryList } from "../audit-list";
import { actorText, auditTargetHref, auditTargetText, OutcomeBadge } from "./present";
import { auditHref, type AuditQuery } from "./query";

/**
 * A resource's 活動 tab (docs/CONSOLE-IA.md §3.6): its audit events newest first, in words,
 * older ones loading as the end nears, and a link to the full log with the same filter.
 *
 * - `filters`: what the API should match (an account's `subject`, a resource's `targetId`).
 * - `link`: the same filter as 稽核紀錄's URL state, for 「在稽核紀錄查看」.
 * - `hideTarget`: the rows are all about this one resource, so the target column says nothing.
 */
export function AuditActivity({
  filters,
  link,
  hideTarget = false,
  selfId,
  empty = "還沒有活動紀錄。",
}: {
  filters: AuditFilters;
  link: Partial<AuditQuery>;
  hideTarget?: boolean;
  /** An account's own page: events about it read 「此帳號」, not its id. */
  selfId?: string;
  empty?: string;
}) {
  const list = useCursorList(auditQueryList(filters), { retainPrevious: true });
  const swap = useContentSwap(list.status === "loading");
  if (list.status !== "ready" || swap.hold)
    return (
      <PageState
        status={swap.hold ? "loading" : list.status}
        message={list.message}
        onRetry={list.reload}
        skeleton={<ListSkeleton variant="two-line" rows={8} />}
      />
    );
  const events = list.items;
  return (
    <div className={swap.fade}>
      {events.length === 0 ? (
        <EmptyState icon={<ClipboardList />} title={empty} />
      ) : (
        <ul aria-label="活動紀錄" className={cn(sectionSurface, "divide-y divide-border")}>
          {events.map((event) => {
            const self = selfId !== undefined && event.targetId === selfId;
            const target = hideTarget || self ? null : auditTargetHref(event);
            return (
              <li key={event.id} className="flex items-start gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-[15px] font-medium">{auditActionLabel(event.action)}</p>
                  <p className="mt-0.5 text-[13px] text-pretty text-muted-foreground">
                    {actorText(event)}
                    {!hideTarget && (
                      <>
                        {" · "}
                        {self ? (
                          "此帳號"
                        ) : target ? (
                          <AppLink href={target} className="hover:text-foreground hover:underline">
                            {auditTargetText(event)}
                          </AppLink>
                        ) : (
                          auditTargetText(event)
                        )}
                      </>
                    )}
                    {" · "}
                    <time dateTime={event.createdAt} className="tabular-nums">
                      {formatShortDate(event.createdAt)}
                    </time>
                  </p>
                </div>
                <OutcomeBadge outcome={event.outcome} />
              </li>
            );
          })}
        </ul>
      )}
      <AutoLoadRow
        className="mt-3"
        hasMore={list.hasMore}
        status={list.more}
        count={events.length}
        onLoad={list.loadMore}
        onRetry={list.retryMore}
        errorText="無法載入較早的紀錄，請再試一次。"
      />
      {events.length > 0 && (
        <p className="mt-4 text-[13px]">
          <AppLink
            href={auditHref(link)}
            className="font-medium text-link underline-offset-4 hover:underline"
          >
            在稽核紀錄查看
          </AppLink>
        </p>
      )}
    </div>
  );
}
