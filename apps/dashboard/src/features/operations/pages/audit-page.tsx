import { useQuery } from "@tanstack/react-query";
import { defaultRangeExtractor, useVirtualizer, type VirtualItem } from "@tanstack/react-virtual";
import { ClipboardList } from "lucide-react";
import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from "react";
import { getUser } from "@/api/client";
import type { AuditEvent } from "@/api/contract";
import { AutoLoadRow } from "@ncku-hsulab/ui/auto-load-row";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { DataState, EmptyState, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Button } from "@ncku-hsulab/ui/button";
import { VIRTUAL_FROM, type VirtualListHandle } from "@ncku-hsulab/ui/virtual-list";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useListQuery } from "@/hooks/use-list-query";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { useRowSizes } from "@ncku-hsulab/ui/hooks/use-row-sizes";
import {
  auditActionGroups,
  auditActionLabel,
  auditTargetLabel,
  auditTargetTypes,
} from "@/lib/audit-labels";
import { formatDate, formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { AppLink } from "@ncku-hsulab/ui/navigation/link";
import { SCROLL_ROOT_ID } from "@ncku-hsulab/ui/lib/scroll-root";
import { auditQueryList } from "../audit-list";
import { ActorPicker } from "../audit/actor-picker";
import {
  ActionText,
  actorText,
  auditTargetHref,
  auditTargetText,
  OutcomeBadge,
} from "../audit/present";
import {
  auditFiltersFor,
  auditQueryDefaults,
  auditRanges,
  isAuditNarrowed,
  normalizeAuditQuery,
  type AuditQuery,
} from "../audit/query";

const crumbs = [
  { label: "管理主控台", href: "/admin" },
  { label: "稽核紀錄", href: "/admin/audit" },
];

/**
 * 稽核紀錄: every audit event newest first, as a table, filtered by who, what, which kind of
 * resource and when; the filters live in the URL. Older pages load as the end nears.
 */
export function AuditPage() {
  const [raw, setQuery] = useListQuery(auditQueryDefaults);
  const query = normalizeAuditQuery(raw);
  // Relative ranges count from when the page opened, so the view keeps one cache entry.
  const [openedAt] = useState(Date.now);
  const filters = auditFiltersFor(query, openedAt);
  const list = useCursorList(auditQueryList(filters), { retainPrevious: true });
  const memory = useRowSizes(`audit:${JSON.stringify(filters)}`);
  const rows = list.items;
  const narrowed = isAuditNarrowed(query);
  // Phones read events as stacked rows; the table needs the width.
  const wide = useMediaQuery("(min-width: 640px)");
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title="稽核紀錄"
        info="登入、帳號、應用與資料的每一次變更，誰在什麼時候做了什麼。"
        refreshing={list.status === "ready" && list.refreshing}
      />
      <AuditFilterBar query={query} onChange={setQuery} />
      {list.status !== "ready" ? (
        <DataState status={list.status} message={list.message} onRetry={list.reload} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<ClipboardList />}
          title={narrowed ? "沒有符合的紀錄" : "沒有稽核紀錄"}
          info={narrowed ? "換個操作者、動作或時間範圍看看。" : "登入與管理操作會記錄在這裡。"}
          action={
            narrowed && (
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery(auditQueryDefaults)}
              >
                清除篩選
              </Button>
            )
          }
        />
      ) : (
        <>
          {wide ? (
            <div className="-mx-4 sm:mx-0">
              {/* Focusable so keyboard users can scroll the wide table sideways. */}
              <section
                aria-busy={list.refreshing}
                className="overflow-x-auto"
                aria-label="稽核事件，可橫向捲動"
                // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard scrolling
                tabIndex={0}
              >
                <table className="w-full min-w-[760px] table-fixed border-collapse text-left text-sm">
                  <caption className="sr-only">稽核事件列表</caption>
                  {/* Fixed columns: rows come and go while scrolling without shifting widths. */}
                  <colgroup>
                    <col className="w-[19%]" />
                    <col className="w-[20%]" />
                    <col className="w-[27%]" />
                    <col className="w-[22%]" />
                    <col className="w-[12%]" />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-border text-xs text-muted-foreground">
                      {["時間", "操作者", "動作", "對象", "結果"].map((name) => (
                        <th key={name} scope="col" className="px-4 py-3 font-medium">
                          {name}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <AuditRows
                    rows={rows}
                    handle={memory.handle}
                    initialSizes={memory.initialSizes}
                    onActor={(actor) => setQuery({ actor })}
                  />
                </table>
              </section>
            </div>
          ) : (
            <AuditCards rows={rows} onActor={(actor) => setQuery({ actor })} />
          )}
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

/** The person behind an id in a filter chip; the id's start until the name arrives. */
function useAccountName(id: string): string {
  const account = useQuery({
    queryKey: ["admin", "user", id],
    queryFn: ({ signal }) => getUser(id, signal),
    enabled: id.length === 36,
    staleTime: 60_000,
  });
  return account.data?.displayName ?? `帳號 ${id.slice(0, 8)}`;
}

function AuditFilterBar({
  query,
  onChange,
}: {
  query: AuditQuery;
  onChange: (patch: Partial<AuditQuery>) => void;
}) {
  const [picking, setPicking] = useState(false);
  const actorName = useAccountName(query.actor === "system" ? "" : query.actor);
  const subjectName = useAccountName(query.subject);
  return (
    <>
      <ListToolbar
        filters={[
          {
            label: "操作者",
            value: query.actor,
            onChange: (actor) => onChange({ actor }),
            more: { label: "選擇成員…", onSelect: () => setPicking(true) },
            options: [
              { value: "", label: "所有人" },
              { value: "system", label: "系統" },
              ...(query.actor && query.actor !== "system"
                ? [{ value: query.actor, label: actorName }]
                : []),
            ],
          },
          {
            label: "動作",
            value: query.action,
            onChange: (action) => onChange({ action }),
            options: [{ value: "", label: "所有動作" }, ...auditActionGroups],
          },
          {
            label: "對象類型",
            value: query.type,
            onChange: (type) => onChange({ type }),
            options: [{ value: "", label: "所有類型" }, ...auditTargetTypes],
          },
          {
            label: "時間",
            value: query.range,
            onChange: (range) => onChange({ range, from: "", to: "" }),
            options: auditRanges.map((item) => ({ ...item })),
          },
        ]}
        chips={[
          ...(query.subject
            ? [{ label: `與 ${subjectName} 有關`, onClear: () => onChange({ subject: "" }) }]
            : []),
          ...(query.target
            ? [
                {
                  label: `對象 ${query.target.slice(0, 8)}`,
                  onClear: () => onChange({ target: "" }),
                },
              ]
            : []),
        ]}
      />
      {query.range === "custom" && (
        // A custom range's dates: the filter sheet has no date fields (component gap).
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-muted-foreground">
          <label className="inline-flex items-center gap-2">
            從
            <input
              type="date"
              value={query.from}
              max={query.to || undefined}
              onChange={(event) => onChange({ from: event.target.value })}
              className="h-9 rounded-full bg-muted/70 px-3 text-foreground outline-none focus-visible:inset-ring focus-visible:inset-ring-ring/60"
            />
          </label>
          <label className="inline-flex items-center gap-2">
            到
            <input
              type="date"
              value={query.to}
              min={query.from || undefined}
              onChange={(event) => onChange({ to: event.target.value })}
              className="h-9 rounded-full bg-muted/70 px-3 text-foreground outline-none focus-visible:inset-ring focus-visible:inset-ring-ring/60"
            />
          </label>
        </div>
      )}
      <ActorPicker
        open={picking}
        onOpenChange={setPicking}
        onPick={(actor) => {
          setPicking(false);
          onChange({ actor });
        }}
      />
    </>
  );
}

/** Phones: one event per row, in words; tap the actor to see only theirs. */
function AuditCards({ rows, onActor }: { rows: AuditEvent[]; onActor: (actor: string) => void }) {
  return (
    <Section label="稽核事件">
      {rows.map((event) => {
        const target = auditTargetHref(event);
        return (
          <ValueRow
            key={event.id}
            label={auditActionLabel(event.action)}
            detail={
              <>
                {event.actorId ? (
                  <button
                    type="button"
                    onClick={() => onActor(event.actorId!)}
                    className="underline-offset-4 hover:underline"
                  >
                    {actorText(event)}
                  </button>
                ) : (
                  actorText(event)
                )}
                {" · "}
                {target ? (
                  <AppLink href={target} className="underline-offset-4 hover:underline">
                    {auditTargetText(event)}
                  </AppLink>
                ) : (
                  auditTargetText(event)
                )}
                {" · "}
                <time dateTime={event.createdAt} className="tabular-nums">
                  {formatShortDate(event.createdAt)}
                </time>
              </>
            }
            trailing={<OutcomeBadge outcome={event.outcome} />}
          />
        );
      })}
    </Section>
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
  onActor,
}: {
  rows: AuditEvent[];
  handle: Ref<VirtualListHandle>;
  initialSizes?: VirtualItem[];
  onActor: (actor: string) => void;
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
    estimateSize: () => 61,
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
        const target = auditTargetHref(event);
        return (
          <tr
            key={key}
            ref={virtual ? virtualizer.measureElement : undefined}
            data-index={index}
            className="align-top transition-colors hover:bg-muted/40"
          >
            <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">
              <time dateTime={event.createdAt} title={formatDate(event.createdAt)}>
                {formatShortDate(event.createdAt)}
              </time>
            </td>
            <td className="px-4 py-3 break-words">
              {event.actorId ? (
                <button
                  type="button"
                  onClick={() => onActor(event.actorId!)}
                  title="只看這個人的紀錄"
                  className="text-left hover:underline focus-visible:underline focus-visible:outline-none"
                >
                  {actorText(event)}
                </button>
              ) : (
                <span className="text-muted-foreground">{actorText(event)}</span>
              )}
            </td>
            <th scope="row" className="px-4 py-3 font-normal break-words">
              <ActionText action={event.action} />
            </th>
            <td className="px-4 py-3 break-words text-muted-foreground">
              {auditTargetLabel(event.targetType)}
              {event.targetId &&
                (target ? (
                  <AppLink
                    href={target}
                    className="mt-0.5 block font-mono text-[12px] text-foreground/80 hover:underline"
                  >
                    {event.targetId.slice(0, 8)}
                  </AppLink>
                ) : (
                  <span className="mt-0.5 block font-mono text-[12px] break-all">
                    {event.targetId.length > 24 ? `${event.targetId.slice(0, 8)}…` : event.targetId}
                  </span>
                ))}
            </td>
            <td className="px-4 py-3">
              <OutcomeBadge outcome={event.outcome} />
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
