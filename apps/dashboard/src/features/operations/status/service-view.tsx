import { useState } from "react";
import { DataState } from "@/components/page-layout";
import { Breakable } from "@/components/resource-list";
import { SubHeader } from "@/components/settings-page";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { HistoryStrip, LatencyChart, StateDot, toneText } from "./charts";
import { loadServiceDetail, type ServiceDetail } from "./client";
import { certificate, durationText, latencyText, percent, stateLabel, stateTone } from "./model";

const REFRESH_MS = 60_000;

/** One service: response time over a day, uptime per period, certificate, recent incidents. */
export function ServiceView({ id, onBack }: { id: string; onBack: () => void }) {
  const [resource, reload] = useResource(
    (signal) => loadServiceDetail(id, signal),
    ["admin", "status", "monitoring", id],
    false,
    false,
    REFRESH_MS,
  );
  if (resource.status !== "ready")
    return (
      <>
        <SubHeader title="服務狀態" back="服務狀態" onBack={onBack} />
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      </>
    );
  return <Detail service={resource.value} onBack={onBack} />;
}

function Detail({ service, onBack }: { service: ServiceDetail; onBack: () => void }) {
  const [now] = useState(() => Date.now());
  const tone = stateTone[service.state];
  const cert = certificate(service.certExpiresAt, now);
  return (
    <>
      <SubHeader
        title={service.name}
        back="服務狀態"
        onBack={onBack}
        description={
          <a
            href={service.url}
            target="_blank"
            rel="noreferrer"
            className="font-mono text-[13px] [overflow-wrap:anywhere] hover:text-foreground"
          >
            <Breakable text={service.url.replace(/^https?:\/\//, "").replace(/\/$/, "")} />
          </a>
        }
      />
      <p className="mb-8 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[15px]">
        <StateDot tone={tone} className="size-2.5" />
        <span className={cn("font-medium", tone === "bad" && "text-destructive")}>
          {stateLabel[service.state]}
        </span>
        {service.lastChangeAt && (
          <span className="text-[13px] text-muted-foreground">
            自 {formatShortDate(service.lastChangeAt)}
          </span>
        )}
      </p>

      <dl className="mb-8 grid grid-cols-3 gap-4">
        {(
          [
            ["24 小時", service.uptime.day],
            ["7 天", service.uptime.week],
            ["30 天", service.uptime.month],
          ] as const
        ).map(([label, value]) => (
          <div key={label}>
            <dt className="text-[13px] text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 text-xl font-semibold tabular-nums">{percent(value)}</dd>
          </div>
        ))}
      </dl>

      <HistoryStrip
        history={service.history}
        end={service.historyEnd}
        stepSeconds={service.historyStepSeconds}
        labelled
        className="h-8"
      />
      <p className="mt-1.5 mb-10 flex justify-between text-[11px] text-muted-foreground">
        <span>30 天前</span>
        <span>現在</span>
      </p>

      <section aria-labelledby="latency-title" className="mb-10">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <h2 id="latency-title" className="text-[13px] font-medium text-muted-foreground">
            回應時間
          </h2>
          <p className="text-[13px] text-muted-foreground tabular-nums">
            目前 <span className="text-foreground">{latencyText(service.latencyMs)}</span>
            <span className="mx-2">·</span>
            P95 <span className="text-foreground">{latencyText(service.latencyP95Ms)}</span>
          </p>
        </div>
        <LatencyChart points={service.latencySeries} />
      </section>

      <dl className="mb-10 grid gap-2 text-[14px]">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">TLS 憑證</dt>
          <dd className={cn(cert.tone !== "good" && toneText[cert.tone])}>{cert.text}</dd>
        </div>
      </dl>

      <section aria-labelledby="incidents-title">
        <h2 id="incidents-title" className="mb-3 text-[13px] font-medium text-muted-foreground">
          最近 7 天的中斷
        </h2>
        {service.incidents.length === 0 ? (
          <p className="text-[14px]">沒有中斷紀錄。</p>
        ) : (
          <ul className="grid gap-3">
            {service.incidents.map((incident) => (
              <li
                key={incident.start}
                className="flex items-baseline justify-between gap-3 text-[14px]"
              >
                <span>
                  {formatShortDate(incident.start)}
                  {incident.end ? (
                    <span className="text-muted-foreground">
                      {" "}
                      – {formatShortDate(incident.end)}
                    </span>
                  ) : (
                    <span className="text-destructive"> 起，仍在中斷</span>
                  )}
                </span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  約 {durationText(incident.seconds)}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-4 text-[12px] text-pretty text-muted-foreground">
          依每 5 分鐘的檢查結果推算，時間誤差約 5 分鐘。
        </p>
      </section>
    </>
  );
}
