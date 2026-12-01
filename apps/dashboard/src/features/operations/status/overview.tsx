import { ChevronRight } from "lucide-react";
import type { MouseEvent } from "react";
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

/**
 * One row per service: state, name, a 24-hour response-time sparkline, the latest response
 * time, 30-day uptime, and the history strip. Full width on phones; the row opens the service.
 */
export function ServiceRows({
  services,
  historyEnd,
  stepSeconds,
  onOpen,
}: {
  services: readonly ServiceSummary[];
  historyEnd: string;
  stepSeconds: number;
  onOpen: (id: string) => void;
}) {
  return (
    <ul aria-label="服務" className="-mx-4 grid gap-1 sm:mx-0">
      {services.map((service) => {
        const tone = stateTone[service.state];
        const trend = seriesStats(service.latencyTrend);
        return (
          <li key={service.id}>
            <a
              href={`/status/${encodeURIComponent(service.id)}`}
              onClick={(event) => inAppClick(event, () => onOpen(service.id))}
              className="group block px-4 py-3 transition-colors hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.035] focus-visible:outline-none sm:-mx-3 sm:rounded-xl sm:px-3"
            >
              <span className="flex items-center gap-2.5">
                <StateDot tone={tone} />
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
                  {service.name}
                  <span className="sr-only">
                    ：{stateLabel[service.state]}
                    {trend && `，24 小時平均回應時間 ${latencyText(Math.round(trend.mean))}`}
                  </span>
                </span>
                <Sparkline values={service.latencyTrend} className="w-11 shrink-0 sm:w-20" />
                <span className="w-14 text-right text-[13px] text-muted-foreground tabular-nums">
                  {service.state === "down" ? (
                    <span className="text-destructive">中斷</span>
                  ) : (
                    latencyText(service.latencyMs)
                  )}
                </span>
                <span
                  className="w-16 text-right text-[14px] font-medium tabular-nums"
                  aria-label={`30 天可用率 ${percent(service.uptime.month)}`}
                >
                  {percent(service.uptime.month)}
                </span>
                <ChevronRight
                  className="-mr-1 size-4 shrink-0 text-muted-foreground/70 transition-transform group-hover:translate-x-0.5"
                  aria-hidden
                />
              </span>
              <HistoryStrip
                history={service.history}
                end={historyEnd}
                stepSeconds={stepSeconds}
                className="mt-2 mr-5 ml-[18px] h-5"
              />
            </a>
          </li>
        );
      })}
    </ul>
  );
}
