import { ListFilter } from "lucide-react";
import { NavIconButton } from "@ncku-hsulab/ui/nav-actions";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@ncku-hsulab/ui/dropdown-menu";
import { Activity } from "lucide-react";
import { useState } from "react";
import { DataTable, DataTableGroup, DataTableRow } from "@ncku-hsulab/ui/data-table";
import { AutoLoadRow } from "@ncku-hsulab/ui/auto-load-row";
import { EmptyState, PageState } from "@ncku-hsulab/ui/page-layout";
import { useCursorList } from "@/hooks/use-cursor-list";
import { listActivity } from "../api/client";
import type { ActivityEvent } from "../api/types";
import { bytesText } from "@/features/operations/status/model";
import { spanText } from "../signing/describe";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";

type Kind = "all" | "SSH" | "FORWARD" | "ROUTE";
/** The kind filter: a menu in the title row (the list below is not a toolbar). */
function KindFilter({ kind, onChange }: { kind: Kind; onChange: (kind: Kind) => void }) {
  const label = kinds.find((item) => item.value === kind)?.label ?? "全部";
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <NavIconButton icon={ListFilter} label={`篩選，目前：${label}`} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuRadioGroup value={kind} onValueChange={(value) => onChange(value as Kind)}>
          {kinds.map((item) => (
            <DropdownMenuRadioItem key={item.value} value={item.value}>
              {item.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const kinds: { value: Kind; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "SSH", label: "SSH" },
  { value: "FORWARD", label: "轉發" },
  { value: "ROUTE", label: "自架服務" },
];

const dayFormat = new Intl.DateTimeFormat("zh-TW", {
  month: "long",
  day: "numeric",
  weekday: "short",
});
const timeFormat = new Intl.DateTimeFormat("zh-TW", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

export function line(event: ActivityEvent) {
  const what =
    event.kind === "SSH"
      ? sshWhat(event)
      : event.kind === "FORWARD"
        ? `轉發${event.service ? ` ${event.service}` : ""}`
        : event.kind === "ROUTE"
          ? `自架服務${event.service ? ` ${event.service}` : ""}`
          : event.kind;
  const bytes = event.bytesIn + event.bytesOut;
  return [
    who(event),
    what,
    event.deviceLabel ? `從 ${event.deviceLabel}` : null,
    event.durationSec ? spanText(event.durationSec) : event.durationSec === null ? "進行中" : null,
    bytes > 0 ? bytesText(bytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** SSH and the local account when the tunnel named it (PROTOCOL.md 12.28): 「SSH · root」. */
const sshWhat = (event: ActivityEvent) => (event.account ? `SSH · ${event.account}` : "SSH");
/** The person, and 「管理員」 when they came in as a Portal administrator, not through their own access. */
const who = (event: ActivityEvent) =>
  event.grantId === "admin" ? `${event.person}（管理員）` : event.person;

const what = (event: ActivityEvent) =>
  event.kind === "SSH"
    ? sshWhat(event)
    : event.kind === "FORWARD"
      ? `轉發${event.service ? ` ${event.service}` : ""}`
      : event.kind === "ROUTE"
        ? `自架服務${event.service ? ` ${event.service}` : ""}`
        : event.kind;
/** Where it fits, the log reads as a table: these columns, one grid for the header and rows. */
const columns = [
  { key: "time", label: "時間", width: "3.5rem", muted: true },
  { key: "who", label: "誰", width: "minmax(4.5rem,0.8fr)" },
  { key: "what", label: "連線", width: "minmax(7rem,2fr)" },
  { key: "device", label: "裝置", width: "minmax(5.5rem,1fr)", muted: true },
  { key: "duration", label: "時長", width: "5.5rem", align: "end" as const },
  { key: "traffic", label: "流量", width: "5.5rem", align: "end" as const, muted: true },
];

/** The kind switch's sticky bar: its padding and the segmented control (tokens toolbarPad, md). */
const TOOLBAR_HEIGHT = "52px";
/** Repeats closer than this (same person, kind, service and device) read as one row. */
const BURST_GAP_MS = 5 * 60 * 1000;

/** A row of the log: one session, or a burst of repeats collapsed into one. */
export type ActivityEntry = {
  event: ActivityEvent;
  count: number;
  /** The earliest start in a burst; `event.at` is the latest. */
  firstAt: string;
  durationSec: number | null;
  bytes: number;
};

const sameTarget = (a: ActivityEvent, b: ActivityEvent) =>
  a.person === b.person &&
  a.grantId === b.grantId &&
  a.account === b.account &&
  a.kind === b.kind &&
  a.service === b.service &&
  a.device === b.device &&
  a.deviceLabel === b.deviceLabel;

/**
 * Collapses repeats (scripts, editors reconnecting): newest first, a session joins the row
 * above when it targets the same thing and started within BURST_GAP_MS of that row's earliest
 * start. Open sessions always stay rows of their own.
 */
export function collapseBursts(events: readonly ActivityEvent[]): ActivityEntry[] {
  const entries: ActivityEntry[] = [];
  for (const event of events) {
    const last = entries.at(-1);
    const bytes = event.bytesIn + event.bytesOut;
    if (
      last &&
      event.durationSec !== null &&
      last.durationSec !== null &&
      sameTarget(last.event, event) &&
      Date.parse(last.firstAt) - Date.parse(event.at) <= BURST_GAP_MS &&
      dayFormat.format(new Date(last.firstAt)) === dayFormat.format(new Date(event.at))
    ) {
      last.count++;
      last.firstAt = event.at;
      last.durationSec += event.durationSec;
      last.bytes += bytes;
      continue;
    }
    entries.push({ event, count: 1, firstAt: event.at, durationSec: event.durationSec, bytes });
  }
  return entries;
}

const entryWhat = (entry: ActivityEntry) =>
  entry.count > 1 ? `${what(entry.event)} · ${entry.count} 次` : what(entry.event);
const entryDuration = (entry: ActivityEntry) =>
  entry.durationSec === null ? "進行中" : entry.durationSec ? spanText(entry.durationSec) : "";
const entryTraffic = (entry: ActivityEntry) => (entry.bytes > 0 ? bytesText(entry.bytes) : "");

/**
 * 最近連線 (proposal §2.7, O5): the 30-day trail (5000 sessions at most per machine), one group
 * per day. The kind filter runs on the server; older pages load as the end nears, and days far
 * from the viewport skip layout and paint.
 */
export function ActivityPage({ machine }: MachineProps) {
  const [kind, setKind] = useState<Kind>("all");
  const filter = kind === "all" ? undefined : kind;
  const list = useCursorList<Awaited<ReturnType<typeof listActivity>>, ActivityEvent>(
    {
      queryKey: ["connect", "activity", machine.id, kind],
      fetchPage: (cursor, signal) => listActivity(machine.id, cursor, signal, filter),
      nextCursor: (page) => page.next,
      items: (page) => page.items,
    },
    { retainPrevious: true },
  );
  const days = new Map<string, ActivityEntry[]>();
  for (const entry of collapseBursts(list.items)) {
    const day = dayFormat.format(new Date(entry.event.at));
    days.set(day, [...(days.get(day) ?? []), entry]);
  }
  return (
    <>
      <MachineHeader title="活動" actions={<KindFilter kind={kind} onChange={setKind} />} />
      <PageState
        status={list.status}
        message={list.message}
        onRetry={list.reload}
        skeleton={<ListSkeleton variant="two-line" rows={8} />}
      >
        {list.status !== "ready" ? null : list.items.length === 0 ? (
          <EmptyState
            icon={<Activity />}
            title={kind === "all" ? "最近 30 天沒有連線" : "最近 30 天沒有這類連線"}
          />
        ) : (
          <>
            <DataTable
              label="最近連線"
              columns={columns}
              stickyTop={`calc(var(--sticky-top) + ${TOOLBAR_HEIGHT})`}
              busy={list.refreshing}
            >
              {[...days].map(([day, entries]) => (
                // Off-screen days skip layout and paint; their last size holds their place.
                <div
                  key={day}
                  role="none"
                  className="[contain-intrinsic-size:auto_480px] [content-visibility:auto] @max-2xl:mb-6 @max-2xl:last:mb-0"
                >
                  <DataTableGroup label={day}>
                    {entries.map((entry) => (
                      <ActivityRow key={entry.event.id} entry={entry} />
                    ))}
                  </DataTableGroup>
                </div>
              ))}
            </DataTable>
            <AutoLoadRow
              className="mt-3"
              hasMore={list.hasMore}
              status={list.more}
              count={list.items.length}
              onLoad={list.loadMore}
              onRetry={list.retryMore}
              errorText="無法載入更早的連線，請再試一次。"
            />
          </>
        )}
      </PageState>
    </>
  );
}

function ActivityRow({ entry }: { entry: ActivityEntry }) {
  const { event } = entry;
  const time = (
    <time
      dateTime={event.at}
      title={entry.count > 1 ? `${timeFormat.format(new Date(entry.firstAt))} 起` : undefined}
    >
      {timeFormat.format(new Date(event.at))}
    </time>
  );
  const ongoing = entry.durationSec === null;
  return (
    <DataTableRow
      cells={{
        time,
        who: who(event),
        what: entryWhat(entry),
        device: event.deviceLabel,
        duration: (
          <span className={ongoing ? "text-muted-foreground" : undefined}>
            {entryDuration(entry)}
          </span>
        ),
        traffic: entryTraffic(entry),
      }}
      compact={{
        title: `${who(event)} · ${entryWhat(entry)}`,
        subtitle:
          [entryDuration(entry), event.deviceLabel].filter(Boolean).join(" · ") || undefined,
        trailing: time,
        trailingDetail: entryTraffic(entry) || undefined,
      }}
    />
  );
}
