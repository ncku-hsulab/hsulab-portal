import { useState } from "react";
import { FilterTabs } from "@/components/filter-tabs";
import { InfoTip } from "@/components/info-tip";
import { DataState } from "@/components/page-layout";
import { Breakable } from "@/components/resource-list";
import { SubHeader } from "@/components/settings-page";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { cn } from "@/lib/utils";
import { HistoryStrip, LineChart, StateDot, toneText, useScrub } from "./charts";
import { loadServiceDetail, ranges, type Range, type ServiceDetail } from "./client";
import { IncidentList, IncidentNote, IncidentSummary } from "./incidents-view";
import { PhaseBar } from "./phase-bar";
import {
  certificate,
  chartCeiling,
  latencyText,
  percent,
  rangeLabel,
  rangeStart,
  seriesStats,
  slotWindow,
  stateLabel,
  stateTone,
  windowText,
} from "./model";

const REFRESH_MS = 60_000;

type Measure = "server" | "total";
const measureLabel: Record<Measure, string> = { server: "回應時間", total: "總時間" };
const measureOptions = [
  { value: "server", label: "回應時間" },
  { value: "total", label: "總時間" },
] as const satisfies readonly { value: Measure; label: string }[];

/** Why 回應時間 is the headline and the probe's total looks slower than a browser feels. */
function LatencyNote() {
  return (
    <InfoTip label="回應時間">
      回應時間是伺服器處理與傳回內容的時間。每次檢測都會重新查詢 DNS 並建立新的 TLS
      連線，所以總時間較長；瀏覽器通常會快取 DNS 並重用連線，實際感受接近回應時間。
    </InfoTip>
  );
}
const rangeOptions = ranges.map((value) => ({ value, label: rangeLabel[value] }));

/**
 * One service over 24 hours, 7 or 30 days: availability and response time (median and
 * p95) per slot, the certificate, and its own incidents of the last 30 days.
 */
export function ServiceView({
  id,
  range,
  onRange,
  onBack,
}: {
  id: string;
  range: Range;
  onRange: (range: Range) => void;
  onBack: () => void;
}) {
  const [resource, reload] = useResource(
    (signal) => loadServiceDetail(id, range, signal),
    ["status", "monitoring", id, range],
    // Switching period keeps the previous charts until the new ones arrive.
    true,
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
  return (
    <Detail
      service={resource.value}
      range={range}
      onRange={onRange}
      onBack={onBack}
      // The previous period's data is shown until this one loads.
      stale={resource.value.range !== range}
    />
  );
}

function Detail({
  service,
  range,
  onRange,
  onBack,
  stale,
}: {
  service: ServiceDetail;
  range: Range;
  onRange: (range: Range) => void;
  onBack: () => void;
  stale: boolean;
}) {
  const [now] = useState(() => Date.now());
  const tone = stateTone[service.state];
  const cert = certificate(service.certExpiresAt, now);
  const scrub = useScrub(service.availability.length);
  // 回應時間 (the server's own time) by default; 總時間 adds DNS and a new connection.
  const [measure, setMeasure] = useState<Measure>("server");
  const plotted = measure === "server" ? service.latency : service.total;
  const median = seriesStats(plotted.p50);
  const p95 = seriesStats(plotted.p95);
  const shown = rangeLabel[service.range];
  const periodUptime = {
    "24h": service.uptime.day,
    "7d": service.uptime.week,
    "30d": service.uptime.month,
  }[service.range];
  const slot =
    scrub.index === null
      ? null
      : slotWindow(
          Date.parse(service.checkedAt),
          service.stepSeconds,
          service.availability.length,
          scrub.index,
        );
  return (
    <>
      <SubHeader
        title={service.name}
        back="服務狀態"
        onBack={onBack}
        description={
          service.url ? (
            <a
              href={service.url}
              target="_blank"
              rel="noreferrer"
              className="font-mono text-[13px] [overflow-wrap:anywhere] hover:text-foreground"
            >
              <Breakable text={service.url.replace(/^https?:\/\//, "").replace(/\/$/, "")} />
            </a>
          ) : undefined
        }
      />
      <p className="mb-6 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[15px]">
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
            <dt className="text-[13px] text-muted-foreground">{label}可用率</dt>
            <dd className="mt-0.5 text-xl font-semibold tabular-nums">{percent(value)}</dd>
          </div>
        ))}
      </dl>

      <FilterTabs
        label="期間"
        value={range}
        options={rangeOptions}
        onChange={onRange}
        className="mb-6"
      />

      <div
        className={cn("transition-opacity duration-150", stale && "opacity-50")}
        aria-busy={stale || undefined}
      >
        <section aria-labelledby="availability-title" className="mb-10">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2 id="availability-title" className="text-[13px] font-medium text-muted-foreground">
              {shown}可用率
            </h2>
            <p className="text-[13px] text-muted-foreground tabular-nums">
              {slot ? windowText(slot.start, slot.end) : "整段"}{" "}
              <span className="font-medium text-foreground">
                {percent(slot ? (service.availability[scrub.index!] ?? null) : periodUptime)}
              </span>
            </p>
          </div>
          <HistoryStrip
            history={service.availability}
            end={service.checkedAt}
            stepSeconds={service.stepSeconds}
            scrub={scrub}
            label={`${shown}可用率`}
            className="h-8"
          />
          <p className="mt-1.5 flex justify-between text-[11px] text-muted-foreground">
            <span>{rangeStart[service.range]}</span>
            <span>現在</span>
          </p>
        </section>

        <section aria-labelledby="latency-title" className="mb-10">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h2
              id="latency-title"
              className="inline-flex items-center gap-1 text-[13px] font-medium text-muted-foreground"
            >
              {measureLabel[measure]}
              <LatencyNote />
            </h2>
            <p className="text-[13px] text-muted-foreground tabular-nums">
              目前{" "}
              <span className="text-foreground">
                {latencyText(measure === "server" ? service.latencyMs : service.totalMs)}
              </span>
            </p>
          </div>
          <FilterTabs
            label="時間計算"
            value={measure}
            options={measureOptions}
            onChange={setMeasure}
            className="mb-4"
          />
          <LineChart
            series={[
              { label: "中位數", values: plotted.p50, tone: "ink" },
              { label: "P95", values: plotted.p95, tone: "blue" },
            ]}
            ceiling={chartCeiling([...plotted.p50, ...plotted.p95])}
            format={latencyText}
            end={service.checkedAt}
            stepSeconds={service.stepSeconds}
            startLabel={rangeStart[service.range]}
            summary={
              median && p95
                ? `${shown}${measureLabel[measure]}：中位數平均 ${latencyText(Math.round(median.mean))}，P95 最高 ${latencyText(p95.max)}`
                : `${shown}沒有${measureLabel[measure]}資料`
            }
            scrub={scrub}
          />
        </section>

        <section aria-labelledby="phases-title" className="mb-10">
          <h2
            id="phases-title"
            className="mb-3 inline-flex items-center gap-1 text-[13px] font-medium text-muted-foreground"
          >
            {shown}每次檢測的時間組成（平均）
            <LatencyNote />
          </h2>
          <PhaseBar values={service.phasesMs} />
        </section>
      </div>

      <dl className="mb-10 grid gap-2 text-[14px]">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">TLS 憑證</dt>
          <dd className={cn(cert.tone !== "good" && toneText[cert.tone])}>{cert.text}</dd>
        </div>
      </dl>

      <section aria-labelledby="incidents-title">
        <h2 id="incidents-title" className="mb-3 text-[13px] font-medium text-muted-foreground">
          中斷紀錄
        </h2>
        <IncidentSummary incidents={service.incidents} />
        <IncidentList incidents={service.incidents} />
        <IncidentNote stepSeconds={service.incidentStepSeconds} />
      </section>
    </>
  );
}
