import { ChevronRight } from "lucide-react";
import type { MouseEvent } from "react";
import { cn } from "@/lib/utils";
import { HistoryStrip, StateDot, toneText } from "./charts";
import type { ClusterStatus, ServiceSummary } from "./client";
import {
  latencyText,
  overallSummary,
  percent,
  percentWhole,
  stateLabel,
  stateTone,
  usageTone,
} from "./model";

/** The page's first line: whether anything needs attention. */
export function SummaryLine({ services }: { services: readonly ServiceSummary[] }) {
  const summary = overallSummary(services);
  return (
    <p className="mb-6 flex items-center gap-2.5 text-[17px] font-medium" aria-live="polite">
      <StateDot tone={summary.tone} className="size-2.5" />
      <span className={summary.tone === "bad" ? "text-destructive" : undefined}>
        {summary.text}
      </span>
    </p>
  );
}

/**
 * One row per service: state, name, 30-day uptime, the history strip and the latest
 * response time. Full width on phones; the whole row opens the service.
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
  function open(event: MouseEvent<HTMLAnchorElement>, id: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    onOpen(id);
  }
  return (
    <ul aria-label="服務" className="-mx-4 grid gap-1 sm:mx-0">
      {services.map((service) => {
        const tone = stateTone[service.state];
        return (
          <li key={service.id}>
            <a
              href={`/admin/status/${service.id}`}
              onClick={(event) => open(event, service.id)}
              className="group block px-4 py-3 transition-colors hover:bg-foreground/[0.035] focus-visible:bg-foreground/[0.035] focus-visible:outline-none sm:-mx-3 sm:rounded-xl sm:px-3"
            >
              <span className="flex items-center gap-2.5">
                <StateDot tone={tone} />
                <span className="min-w-0 flex-1 truncate text-[15px] font-medium">
                  {service.name}
                  <span className="sr-only">：{stateLabel[service.state]}</span>
                </span>
                <span className="text-[13px] text-muted-foreground tabular-nums">
                  {service.state === "down" ? (
                    <span className="text-destructive">無法連線</span>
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
                className="mt-2 ml-[18px] h-5 mr-5"
              />
            </a>
          </li>
        );
      })}
    </ul>
  );
}

function Meter({ label, value }: { label: string; value: number | null }) {
  const tone = usageTone(value);
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-2 text-[13px]">
        <span className="truncate text-muted-foreground">{label}</span>
        <span className={cn("font-medium tabular-nums", tone !== "good" && toneText[tone])}>
          {percentWhole(value)}
        </span>
      </div>
      <div aria-hidden className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn(
            "h-full rounded-full",
            tone === "bad" ? "bg-destructive" : tone === "warn" ? "bg-warning" : "bg-foreground/70",
          )}
          style={{ width: `${Math.round((value ?? 0) * 100)}%` }}
        />
      </div>
    </div>
  );
}

/** Node resources and the production namespace's pods, from the same Prometheus. */
export function ClusterSection({ cluster }: { cluster: ClusterStatus }) {
  const restarted = cluster.restarts.pods;
  return (
    <section className="mt-10" aria-labelledby="cluster-title">
      <h2 id="cluster-title" className="mb-3 text-[13px] font-medium text-muted-foreground">
        叢集資源
      </h2>
      {cluster.nodes.length === 0 && (
        <p className="text-[13px] text-muted-foreground">沒有節點資料。</p>
      )}
      <div className="grid gap-6">
        {cluster.nodes.map((node) => (
          <div key={node.name}>
            {cluster.nodes.length > 1 && (
              <p className="mb-2 text-[14px] font-medium">{node.name}</p>
            )}
            <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
              <Meter label="CPU" value={node.cpu} />
              <Meter label="記憶體" value={node.memory} />
              {node.disks.map((disk) => (
                <Meter
                  key={disk.mount}
                  label={disk.mount === "/" ? "系統磁碟" : disk.mount}
                  value={disk.used}
                />
              ))}
            </div>
          </div>
        ))}
      </div>
      <dl className="mt-6 grid gap-2 text-[14px]">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">未就緒的 Pod</dt>
          <dd className={cn("tabular-nums", cluster.notReady.length > 0 && "text-destructive")}>
            {cluster.notReady.length === 0 ? "無" : cluster.notReady.join("、")}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">24 小時內重新啟動</dt>
          <dd className={cn("tabular-nums", cluster.restarts.total > 0 && "text-warning")}>
            {cluster.restarts.total === 0 ? "無" : `${cluster.restarts.total} 次`}
          </dd>
          {restarted.length > 0 && (
            <dd className="w-full text-[13px] [overflow-wrap:anywhere] text-muted-foreground">
              {restarted.map((pod) => `${pod.name} ×${pod.count}`).join("、")}
            </dd>
          )}
        </div>
      </dl>
      <p className="mt-3 text-[12px] text-muted-foreground">命名空間 {cluster.namespace}</p>
    </section>
  );
}
