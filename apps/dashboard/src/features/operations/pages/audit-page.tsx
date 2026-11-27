import { defaultRangeExtractor, useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { ClipboardList } from "lucide-react";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import type { AuditEvent } from "@/api/contract";
import { AutoLoadRow } from "@/components/auto-load-row";
import { Card, DataState, EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { VIRTUAL_FROM, type VirtualListHandle } from "@/components/virtual-list";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useScrollMemory } from "@/hooks/use-scroll-memory";
import { formatDate } from "@/lib/format-date";
import { SCROLL_ROOT_ID } from "@/lib/scroll-root";
import { auditList } from "../audit-list";

/** Audit events, newest first; older pages load as the end of the table nears. */
export function AuditPage() {
  const list = useCursorList(auditList, { retainPrevious: true });
  const memory = useScrollMemory("audit", list.status === "ready");
  const rows = list.items;
  return (
    <>
      <PageHeader title="稽核紀錄" actions={<RefreshButton onClick={list.reload} />} />
      {list.status !== "ready" ? (
        <DataState status={list.status} message={list.message} onRetry={list.reload} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ClipboardList />}
          title="沒有稽核紀錄"
          description="登入與管理操作會記錄在這裡。"
        />
      ) : (
        <>
          <Card className="overflow-hidden">
            {/* Focusable so keyboard users can scroll the wide table sideways. */}
            <section
              aria-busy={list.refreshing}
              className="overflow-x-auto"
              aria-label="稽核事件，可橫向捲動"
              // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard scrolling
              tabIndex={0}
            >
              <table className="w-full min-w-[720px] table-fixed border-collapse text-left text-sm">
                <caption className="sr-only">稽核事件列表</caption>
                {/* Fixed columns: rows come and go while scrolling without shifting widths. */}
                <colgroup>
                  <col className="w-[26%]" />
                  <col className="w-[22%]" />
                  <col className="w-[20%]" />
                  <col className="w-[20%]" />
                  <col className="w-[12%]" />
                </colgroup>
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
                <AuditRows rows={rows} handle={memory.handle} initialSizes={memory.initialSizes} />
              </table>
            </section>
          </Card>
          <AutoLoadRow
            className="mt-3"
            hasMore={list.hasMore}
            status={list.more}
            count={rows.length}
            onLoad={list.loadMore}
            onRetry={list.retryMore}
            errorText="無法載入較早的紀錄，請再試一次。"
          />
          <output aria-live="polite" className="sr-only">
            {list.more === "loading" ? "正在載入較早的紀錄…" : `已載入 ${rows.length} 筆`}
          </output>
        </>
      )}
    </>
  );
}

const appScrollRoot = () => document.getElementById(SCROLL_ROOT_ID);

/**
 * The table body. Past `VIRTUAL_FROM` rows only those near the viewport are rendered, between
 * two spacer rows that keep the table's height; row heights are measured as they render.
 */
function AuditRows({
  rows,
  handle,
  initialSizes,
}: {
  rows: AuditEvent[];
  handle: Ref<VirtualListHandle>;
  initialSizes?: VirtualItem[];
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  const [scrollMargin, setScrollMargin] = useState(0);
  const [initial] = useState(() => initialSizes ?? []);
  const virtual = rows.length >= VIRTUAL_FROM;
  // Not compiled by React Compiler; the instance re-renders this component itself.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer<HTMLElement, HTMLTableRowElement>({
    count: rows.length,
    enabled: virtual,
    getScrollElement: appScrollRoot,
    estimateSize: () => 53,
    getItemKey: (index) => rows[index]!.id,
    overscan: 8,
    scrollMargin,
    initialMeasurementsCache: initial,
    useFlushSync: false,
    rangeExtractor: defaultRangeExtractor,
  });
  useImperativeHandle(handle, () => ({ sizes: () => virtualizer.takeSnapshot() }), [virtualizer]);

  useLayoutEffect(() => {
    const element = body.current;
    const scroller = appScrollRoot();
    if (!element || !scroller) return;
    const update = () =>
      setScrollMargin(
        Math.round(
          element.getBoundingClientRect().top -
            scroller.getBoundingClientRect().top +
            scroller.scrollTop,
        ),
      );
    update();
    const observer = new ResizeObserver(update);
    for (const child of Array.from(scroller.children)) observer.observe(child);
    return () => observer.disconnect();
  }, []);

  const shown = virtual
    ? virtualizer.getVirtualItems()
    : rows.map((_, index) => ({ index, key: rows[index]!.id }));
  const first = virtual ? virtualizer.getVirtualItems()[0] : undefined;
  const last = virtual ? virtualizer.getVirtualItems().at(-1) : undefined;
  const before = first ? first.start - scrollMargin : 0;
  const after = last ? virtualizer.getTotalSize() - (last.end - scrollMargin) : 0;

  return (
    <tbody ref={body} className="divide-y divide-border">
      {before > 0 && (
        <tr aria-hidden style={{ height: before }}>
          <td colSpan={5} aria-hidden className="p-0" />
        </tr>
      )}
      {shown.map(({ index, key }) => {
        const event = rows[index]!;
        return (
          <tr
            key={key}
            ref={virtual ? virtualizer.measureElement : undefined}
            data-index={index}
            className="transition-colors hover:bg-muted/40"
          >
            <td className="px-5 py-3.5 whitespace-nowrap text-muted-foreground tabular-nums">
              {formatDate(event.createdAt)}
            </td>
            <td className="px-5 py-3.5 break-words">
              {event.actorName ?? event.actorId ?? "—"}
              {event.actorName && event.actorId && (
                <span
                  className="mt-0.5 block font-mono text-[11px] break-all text-muted-foreground"
                  title="操作者 ID"
                >
                  {event.actorId}
                </span>
              )}
            </td>
            <th scope="row" className="px-5 py-3.5 font-mono text-[13px] font-medium break-all">
              {event.action}
            </th>
            <td className="px-5 py-3.5 break-all text-muted-foreground">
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
        );
      })}
      {after > 0 && (
        <tr aria-hidden style={{ height: after }}>
          <td colSpan={5} aria-hidden className="p-0" />
        </tr>
      )}
    </tbody>
  );
}
