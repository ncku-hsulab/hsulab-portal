import type { MouseEvent, ReactNode } from "react";
import { NavigationRow, Section } from "@ncku-hsulab/ui/list";
import { groupBySection } from "@/lib/application-category";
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

/** The ⓘ on 成員的應用. */
const memberInfo = "成員自己建立、沒有公開類別的應用；它們中斷不影響實驗室服務。";

/**
 * The services by the rule every app list uses: the categories, then 成員的應用 (members' apps
 * without a public category, each with its owner), then 未分類. One row per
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
  const shown = groupBySection(services);
  return (
    <>
      {shown.map((group, index) => (
        <Section
          key={group.key}
          caption={group.title}
          info={group.section === "member" ? memberInfo : undefined}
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
          {service.owner && (
            <span className="ml-1.5 text-[13px] font-normal text-muted-foreground">
              <span className="sr-only">，</span>
              {service.owner}
            </span>
          )}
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
