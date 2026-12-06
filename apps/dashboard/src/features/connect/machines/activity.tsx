import { useInfiniteQuery } from "@tanstack/react-query";
import { Bleed } from "@ncku-hsulab/ui/bleed";
import { Activity } from "lucide-react";
import { useState } from "react";
import { DataTable, DataTableGroup, DataTableRow } from "@ncku-hsulab/ui/data-table";
import { ActionRow, Section } from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { errorMessage } from "@/lib/errors";
import { listActivity } from "../api/client";
import type { ActivityEvent } from "../api/types";
import { bytesText } from "@/features/operations/status/model";
import { spanText } from "../signing/describe";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";

type Kind = "all" | "SSH" | "FORWARD" | "ROUTE";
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
      ? "SSH"
      : event.kind === "FORWARD"
        ? `轉發${event.service ? ` ${event.service}` : ""}`
        : event.kind === "ROUTE"
          ? `自架服務${event.service ? ` ${event.service}` : ""}`
          : event.kind;
  const bytes = event.bytesIn + event.bytesOut;
  return [
    event.person,
    what,
    event.deviceLabel ? `從 ${event.deviceLabel}` : null,
    event.durationSec ? spanText(event.durationSec) : event.durationSec === null ? "進行中" : null,
    bytes > 0 ? bytesText(bytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const what = (event: ActivityEvent) =>
  event.kind === "SSH"
    ? "SSH"
    : event.kind === "FORWARD"
      ? `轉發${event.service ? ` ${event.service}` : ""}`
      : event.kind === "ROUTE"
        ? `自架服務${event.service ? ` ${event.service}` : ""}`
        : event.kind;
/** How long it lasted; 「進行中」 while it is still open; nothing when unknown. */
const duration = (event: ActivityEvent) =>
  event.durationSec === null ? "進行中" : event.durationSec ? spanText(event.durationSec) : "";
const traffic = (event: ActivityEvent) => {
  const bytes = event.bytesIn + event.bytesOut;
  return bytes > 0 ? bytesText(bytes) : "";
};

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

/** 最近連線 (proposal §2.7, O5): the 30-day audit trail, one group per day. */
export function ActivityPage({ machine }: MachineProps) {
  const [kind, setKind] = useState<Kind>("all");
  const query = useInfiniteQuery({
    queryKey: ["connect", "activity", machine.id],
    queryFn: ({ pageParam, signal }) => listActivity(machine.id, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.next,
  });
  const events = (query.data?.pages ?? [])
    .flatMap((page) => page.items)
    .filter((event) => kind === "all" || event.kind === kind);
  const days = new Map<string, ActivityEvent[]>();
  for (const event of events) {
    const day = dayFormat.format(new Date(event.at));
    days.set(day, [...(days.get(day) ?? []), event]);
  }
  return (
    <>
      <MachineHeader title="活動" />
      <div className="sticky top-[var(--sticky-top)] isolate z-20 -mx-4 mb-4 px-4 py-2 sm:mx-0 sm:px-0">
        <Bleed />
        <Segmented label="連線類型" value={kind} onChange={setKind} options={kinds} />
      </div>
      <PageState
        status={
          query.status === "pending" ? "loading" : query.status === "error" ? "error" : "ready"
        }
        message={
          query.status === "error" ? errorMessage(query.error, "資料暫時無法載入。") : undefined
        }
        onRetry={() => void query.refetch()}
        skeleton={<ListSkeleton variant="two-line" rows={8} />}
      >
        {query.status !== "success" ? null : events.length === 0 ? (
          <EmptyState icon={<Activity />} title="最近 30 天沒有連線" />
        ) : (
          <>
            <DataTable
              label="最近連線"
              columns={columns}
              stickyTop={`calc(var(--sticky-top) + ${TOOLBAR_HEIGHT})`}
              busy={query.isFetching}
            >
              {[...days].map(([day, items]) => (
                <DataTableGroup key={day} label={day}>
                  {items.map((event) => {
                    const time = (
                      <time dateTime={event.at}>{timeFormat.format(new Date(event.at))}</time>
                    );
                    const ongoing = event.durationSec === null;
                    return (
                      <DataTableRow
                        key={event.id}
                        cells={{
                          time,
                          who: event.person,
                          what: what(event),
                          device: event.deviceLabel,
                          duration: (
                            <span className={ongoing ? "text-muted-foreground" : undefined}>
                              {duration(event)}
                            </span>
                          ),
                          traffic: traffic(event),
                        }}
                        compact={{
                          title: `${event.person} · ${what(event)}`,
                          subtitle:
                            [duration(event), event.deviceLabel].filter(Boolean).join(" · ") ||
                            undefined,
                          trailing: time,
                          trailingDetail: traffic(event) || undefined,
                        }}
                      />
                    );
                  })}
                </DataTableGroup>
              ))}
            </DataTable>
            {query.hasNextPage && (
              <Section label="更早">
                <ActionRow
                  label="載入更早的連線"
                  busy={query.isFetchingNextPage}
                  onClick={() => void query.fetchNextPage()}
                />
              </Section>
            )}
          </>
        )}
      </PageState>
    </>
  );
}
