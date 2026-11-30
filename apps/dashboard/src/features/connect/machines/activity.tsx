import { useInfiniteQuery } from "@tanstack/react-query";
import { useState } from "react";
import { DataState } from "@/components/page-layout";
import { FilterTabs } from "@/components/filter-tabs";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { listActivity } from "../api/client";
import type { ActivityEvent } from "../api/types";
import { bytesText } from "@/features/operations/status/model";
import { spanText } from "../signing/describe";
import { Quiet } from "../lib/ui";
import { MachineHeader, type MachineProps } from "./machine-screen";

type Kind = "all" | "SSH" | "FORWARD" | "ROUTE";
const kinds: { value: Kind; label: string }[] = [
  { value: "all", label: "全部" },
  { value: "SSH", label: "SSH" },
  { value: "FORWARD", label: "轉發" },
  { value: "ROUTE", label: "公開路由" },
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
          ? `公開路由${event.service ? ` ${event.service}` : ""}`
          : event.kind;
  const bytes = event.bytesIn + event.bytesOut;
  return [
    event.person,
    what,
    // TODO(contract): `device` is the key ID only; a label would read better.
    event.durationSec ? spanText(event.durationSec) : event.durationSec === null ? "連線中" : null,
    bytes > 0 ? bytesText(bytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 最近連線 (proposal §2.7, O5): the 30-day audit trail, grouped by day. */
export function ActivityPage({ machine, nav }: MachineProps) {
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
      <MachineHeader
        machine={machine}
        nav={nav}
        title="最近連線"
        description="最近 30 天，誰在什麼時候連線。"
      />
      <FilterTabs
        label="連線類型"
        value={kind}
        options={kinds}
        onChange={setKind}
        className="mb-5"
      />
      {query.status === "pending" ? (
        <DataState status="loading" onRetry={() => void query.refetch()} />
      ) : query.status === "error" ? (
        <DataState
          status="error"
          message={errorMessage(query.error, "資料暫時無法載入。")}
          onRetry={() => void query.refetch()}
        />
      ) : events.length === 0 ? (
        <Quiet title="最近 30 天沒有連線" />
      ) : (
        <div className="grid gap-6">
          {[...days].map(([day, items]) => (
            <section key={day} aria-label={day}>
              <h2 className="sticky top-0 z-10 -mx-4 bg-background/95 px-4 py-1.5 text-[13px] font-medium text-muted-foreground backdrop-blur sm:mx-0 sm:px-1">
                {day}
              </h2>
              <ul className="-mx-4 divide-y divide-border sm:mx-0">
                {items.map((event) => (
                  <li key={event.id} className="flex gap-3 px-4 py-3 text-[14px] sm:px-1">
                    <time
                      dateTime={event.at}
                      className="w-12 shrink-0 text-muted-foreground tabular-nums"
                    >
                      {timeFormat.format(new Date(event.at))}
                    </time>
                    <span className="min-w-0 flex-1 text-pretty">{line(event)}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          {query.hasNextPage && (
            <Button
              variant="ghost"
              className="justify-self-start rounded-full"
              disabled={query.isFetchingNextPage}
              onClick={() => void query.fetchNextPage()}
            >
              載入更早的連線
            </Button>
          )}
        </div>
      )}
    </>
  );
}
