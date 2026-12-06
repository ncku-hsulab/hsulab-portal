import { useInfiniteQuery } from "@tanstack/react-query";
import { Bleed } from "@ncku-hsulab/ui/bleed";
import { Activity } from "lucide-react";
import { useState } from "react";
import { ActionRow, ColumnsHeader, ColumnsRow, Section } from "@ncku-hsulab/ui/list";
import { DataState, EmptyState } from "@ncku-hsulab/ui/page-layout";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { errorMessage } from "@/lib/errors";
import { listActivity } from "../api/client";
import type { ActivityEvent } from "../api/types";
import { bytesText } from "@/features/operations/status/model";
import { spanText } from "../signing/describe";
import { MachineHeader, type MachineProps } from "./machine-screen";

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
    event.durationSec ? spanText(event.durationSec) : event.durationSec === null ? "連線中" : null,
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
const duration = (event: ActivityEvent) =>
  event.durationSec ? spanText(event.durationSec) : event.durationSec === null ? "連線中" : "";
const traffic = (event: ActivityEvent) => {
  const bytes = event.bytesIn + event.bytesOut;
  return bytes > 0 ? bytesText(bytes) : "";
};

/** Wide screens read the log as a table: these columns, under one header. */
const template = "4rem minmax(6rem,1fr) minmax(8rem,1.4fr) minmax(7rem,1fr) 6rem 6rem";
const columns = [
  { label: "時間" },
  { label: "誰" },
  { label: "連線" },
  { label: "裝置" },
  { label: "時長", align: "end" as const },
  { label: "流量", align: "end" as const },
];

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
      <div className="sticky top-[var(--sticky-top)] isolate z-10 -mx-4 mb-4 px-4 py-2 sm:mx-0 sm:px-0">
        <Bleed />
        <Segmented label="連線類型" value={kind} onChange={setKind} options={kinds} />
        {events.length > 0 && (
          <ColumnsHeader template={template} columns={columns} className="mt-3" />
        )}
      </div>
      {query.status === "pending" ? (
        <DataState status="loading" onRetry={() => void query.refetch()} />
      ) : query.status === "error" ? (
        <DataState
          status="error"
          message={errorMessage(query.error, "資料暫時無法載入。")}
          onRetry={() => void query.refetch()}
        />
      ) : events.length === 0 ? (
        <EmptyState icon={<Activity />} title="最近 30 天沒有連線" />
      ) : (
        <>
          {[...days].map(([day, items]) => (
            <Section key={day} caption={day}>
              {items.map((event) => {
                const time = (
                  <time dateTime={event.at} className="tabular-nums">
                    {timeFormat.format(new Date(event.at))}
                  </time>
                );
                return (
                  <ColumnsRow
                    key={event.id}
                    template={template}
                    label={`${event.person} · ${what(event)}`}
                    detail={[
                      event.deviceLabel && `從 ${event.deviceLabel}`,
                      duration(event),
                      traffic(event),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                    value={time}
                    cells={[
                      <span key="time" className="text-muted-foreground">
                        {time}
                      </span>,
                      event.person,
                      what(event),
                      <span key="device" className="text-muted-foreground">
                        {event.deviceLabel ?? "—"}
                      </span>,
                      <span key="duration" className="block text-right tabular-nums">
                        {duration(event)}
                      </span>,
                      <span
                        key="traffic"
                        className="block text-right text-muted-foreground tabular-nums"
                      >
                        {traffic(event)}
                      </span>,
                    ]}
                  />
                );
              })}
            </Section>
          ))}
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
    </>
  );
}
