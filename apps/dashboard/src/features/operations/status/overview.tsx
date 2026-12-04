import type { MouseEvent, ReactNode } from "react";
import { NavigationRow, Section } from "@/components/list";
import { HistoryStrip, Sparkline, StateDot } from "./charts";
import type { ServiceSummary } from "./client";
import {
  latencyText,
  overallSummary,
  overallUptime,
  percent,
  seriesStats,
  stateLabel,
  stateTone,
} from "./model";

/** The page's first line: whether anything needs attention, and the month's availability. */
export function SummaryLine({
  services,
  className = "mb-5 text-[17px]",
}: {
  services: readonly ServiceSummary[];
  className?: string;
}) {
  const summary = overallSummary(services);
  const uptime = overallUptime(services);
  return (
    <p
      className={`flex flex-wrap items-center gap-x-2.5 gap-y-1 font-medium ${className}`}
      aria-live="polite"
    >
      <StateDot tone={summary.tone} className="size-2.5" />
      <span className={summary.tone === "bad" ? "text-destructive" : undefined}>
        {summary.text}
      </span>
      {uptime !== null && (
        <span className="font-normal text-muted-foreground">
          <span aria-hidden>· </span>30 天可用率{" "}
          <span className="text-foreground tabular-nums">{percent(uptime)}</span>
        </span>
      )}
    </p>
  );
}

/** A link that opens in-app on a plain click and stays a real link otherwise. */
export function inAppClick(event: MouseEvent<HTMLAnchorElement>, open: () => void) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return;
  event.preventDefault();
  open();
}

const groups = [
  { key: "lab", caption: "實驗室服務" },
  { key: "infrastructure", caption: "基礎建設" },
  { key: "member", caption: "成員的應用", info: "成員自己建立的應用；它們中斷不影響實驗室服務。" },
] as const;

/**
 * The services in three sections: the lab's services, the infrastructure under them, and apps
 * members made for themselves (listed apart, so they never crowd the main list). One row per
 * service: state, name, the 30-day uptime, a response-time sparkline and the latest response
 * time, and the history strip under the name. The row opens the service.
 */
export function ServiceSections({
  services,
  historyEnd,
  stepSeconds,
  onOpen,
  footer,
}: {
  services: readonly ServiceSummary[];
  historyEnd: string;
  stepSeconds: number;
  onOpen: (id: string) => void;
  /** Under the last section (更新於…). */
  footer?: ReactNode;
}) {
  const shown = groups
    .map((group) => ({ ...group, items: services.filter((item) => item.group === group.key) }))
    .filter((group) => group.items.length > 0);
  return (
    <>
      {shown.map((group, index) => (
        <Section
          key={group.key}
          caption={group.caption}
          info={"info" in group ? group.info : undefined}
          footer={index === shown.length - 1 ? footer : undefined}
        >
          {group.items.map((service) => (
            <ServiceRow
              key={service.id}
              service={service}
              historyEnd={historyEnd}
              stepSeconds={stepSeconds}
              onOpen={onOpen}
            />
          ))}
        </Section>
      ))}
    </>
  );
}

function ServiceRow({
  service,
  historyEnd,
  stepSeconds,
  onOpen,
}: {
  service: ServiceSummary;
  historyEnd: string;
  stepSeconds: number;
  onOpen: (id: string) => void;
}) {
  const tone = stateTone[service.state];
  const trend = seriesStats(service.latencyTrend);
  return (
    <NavigationRow
      href={`/status/${encodeURIComponent(service.id)}`}
      onNavigate={() => onOpen(service.id)}
      leading={<StateDot tone={tone} className="mx-[3px]" />}
      title={
        <>
          {service.name}
          <span className="sr-only">
            ：{stateLabel[service.state]}
            {trend && `，24 小時平均回應時間 ${latencyText(Math.round(trend.mean))}`}
          </span>
        </>
      }
      subtitle={
        <HistoryStrip
          history={service.history}
          end={historyEnd}
          stepSeconds={stepSeconds}
          className="mt-1 h-4"
        />
      }
      trailing={
        <span className="flex shrink-0 items-center gap-2.5">
          <Sparkline values={service.latencyTrend} className="hidden w-16 sm:block" />
          <span className="w-12 text-right text-[13px] text-muted-foreground tabular-nums">
            {service.state === "down" ? (
              <span className="text-destructive">中斷</span>
            ) : (
              latencyText(service.latencyMs)
            )}
          </span>
          <span
            className="w-14 text-right text-[15px] font-medium tabular-nums"
            aria-label={`30 天可用率 ${percent(service.uptime.month)}`}
          >
            {percent(service.uptime.month)}
          </span>
        </span>
      }
    />
  );
}
