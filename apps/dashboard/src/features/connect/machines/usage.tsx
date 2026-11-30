import { useEffect, useState } from "react";
import { Segmented } from "@/components/segmented";
import {
  Figure,
  LineChart,
  UsageBar,
  useScrub,
  type LineSeries,
} from "@/features/operations/status/charts";
import {
  bytesText,
  chartCeiling,
  mountLabel,
  percentWhole,
  rateText,
  slotWindow,
  usageTone,
  windowText,
} from "@/features/operations/status/model";
import { getMetrics } from "../api/client";
import { LIVE_SLOTS, LIVE_STEP_SECONDS, useLiveSamples } from "../api/live";
import type { MachineDetail, MetricsSample } from "../api/types";
import { useConnect } from "../lib/query";

/**
 * Live usage (proposal §4), drawn with the status page's own SVG charts: no chart library,
 * scrubbable by pointer, finger and arrow keys, nothing animated. 即時 is the 2-second
 * stream (5 minutes); 24 小時 is the relay's 60-second ring buffer in 5-minute slots.
 */

type Range = "live" | "24h";
type Series = { values: (number | null)[]; now: number | null };

const DAY_SLOTS = 288;
const DAY_STEP = 300;

/** Samples into evenly spaced slots ending now; empty slots stay null (the pen lifts). */
export function toSlots(
  samples: MetricsSample[],
  read: (sample: MetricsSample) => number | null | undefined,
  slots: number,
  stepSeconds: number,
  end: number,
): Series {
  const values: (number | null)[] = Array.from({ length: slots }, () => null);
  const sums = Array.from({ length: slots }, () => ({ total: 0, count: 0 }));
  for (const sample of samples) {
    const value = read(sample);
    if (value === null || value === undefined) continue;
    const back = Math.floor((end - Date.parse(sample.t)) / 1000 / stepSeconds);
    const index = slots - 1 - back;
    if (index < 0 || index >= slots) continue;
    sums[index]!.total += value;
    sums[index]!.count++;
  }
  sums.forEach((slot, index) => {
    if (slot.count) values[index] = slot.total / slot.count;
  });
  const last = samples.length ? read(samples[samples.length - 1]!) : null;
  return { values, now: last ?? null };
}

/** The chart's right edge: now, moving with the live samples (or each minute). */
function useNow(stepMs: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), stepMs);
    return () => window.clearInterval(timer);
  }, [stepMs]);
  return now;
}

export function UsagePanel({ machine }: { machine: MachineDetail }) {
  const [range, setRange] = useState<Range>(machine.online ? "live" : "24h");
  const now = useNow(range === "live" ? LIVE_STEP_SECONDS * 1000 : 60_000);
  const live = useLiveSamples(machine.id, range === "live" && machine.online);
  const [day] = useConnect(
    ["metrics", machine.id, "24h"],
    (signal) => getMetrics(machine.id, "24h", signal),
    { enabled: range === "24h" || !machine.online, refreshMs: 60_000 },
  );
  const samples = range === "live" ? live.samples : day.status === "ready" ? day.value : [];
  const slots = range === "live" ? LIVE_SLOTS : DAY_SLOTS;
  const step = range === "live" ? LIVE_STEP_SECONDS : DAY_STEP;
  const lastAt = samples.length ? Date.parse(samples[samples.length - 1]!.t) : now;
  const end = machine.online ? now : lastAt;
  const startLabel = range === "live" ? "5 分鐘前" : "24 小時前";
  const memoryTotal = machine.inventory?.memoryBytes ?? null;
  const gpus = machine.inventory?.gpus ?? [];
  const latest = samples[samples.length - 1];
  const hasNetwork = samples.some((sample) => sample.networkRxBytesPerSec !== undefined);
  const series = (read: (sample: MetricsSample) => number | null | undefined) =>
    toSlots(samples, read, slots, step, end);

  return (
    <section aria-labelledby="usage-title" className="mb-10">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 id="usage-title" className="text-[15px] font-semibold">
          使用狀況
        </h2>
        {machine.online ? (
          <Segmented
            label="時間範圍"
            value={range}
            onChange={setRange}
            options={[
              { value: "live", label: "即時" },
              { value: "24h", label: "24 小時" },
            ]}
          />
        ) : (
          <span className="text-[13px] text-muted-foreground">
            機器離線
            {latest &&
              ` · 最後資料 ${new Date(latest.t).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false })}`}
          </span>
        )}
        {range === "live" && live.state === "stalled" && (
          <span className="text-[13px] text-warning">即時資料暫停 · 重新連線中</span>
        )}
      </div>
      {samples.length === 0 ? (
        <p className="py-6 text-[14px] text-muted-foreground">
          {range === "live" && live.state !== "offline" ? "正在連線…" : "上線後一分鐘內會有資料"}
        </p>
      ) : (
        <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
          <Metric
            label="CPU"
            series={series((sample) => sample.cpuPercent / 100)}
            end={end}
            step={step}
            startLabel={startLabel}
          />
          <Metric
            label="記憶體"
            series={series((sample) => (memoryTotal ? sample.memoryUsedBytes / memoryTotal : null))}
            detail={(ratio) =>
              memoryTotal && ratio !== null
                ? `${bytesText(ratio * memoryTotal)} / ${bytesText(memoryTotal)}`
                : undefined
            }
            end={end}
            step={step}
            startLabel={startLabel}
          />
          {gpus.map((gpu, index) => (
            <Metric
              key={index}
              label={`GPU ${index}${gpu.name ? ` · ${gpu.name}` : ""}`}
              series={series((sample) => {
                const value = sample.gpus?.[index]?.utilizationPercent;
                return value === undefined ? null : value / 100;
              })}
              detail={() => {
                const used = latest?.gpus?.[index]?.memoryUsedBytes;
                return used !== undefined && gpu.memoryBytes
                  ? `${bytesText(used)} / ${bytesText(gpu.memoryBytes)}`
                  : undefined;
              }}
              end={end}
              step={step}
              startLabel={startLabel}
            />
          ))}
          {hasNetwork && (
            <Network
              receive={series((sample) => sample.networkRxBytesPerSec)}
              transmit={series((sample) => sample.networkTxBytesPerSec)}
              end={end}
              step={step}
              startLabel={startLabel}
            />
          )}
          {(latest?.disks ?? []).length > 0 && (
            <div className="grid gap-3 sm:col-span-2">
              {(latest?.disks ?? []).map((disk) => {
                const ratio =
                  disk.usedBytes !== undefined && disk.totalBytes
                    ? disk.usedBytes / disk.totalBytes
                    : null;
                return (
                  <div key={disk.mount} className="grid gap-1.5">
                    <p className="flex justify-between text-[13px]">
                      <span className="text-muted-foreground">
                        磁碟 {mountLabel(disk.mount ?? "")}
                      </span>
                      <span className="tabular-nums">
                        {percentWhole(ratio)}
                        {disk.totalBytes ? ` · ${bytesText(disk.totalBytes)}` : ""}
                      </span>
                    </p>
                    <UsageBar value={ratio} tone={usageTone(ratio)} />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

function Metric({
  label,
  series,
  detail,
  end,
  step,
  startLabel,
}: {
  label: string;
  series: Series;
  detail?: (value: number | null) => string | undefined;
  end: number;
  step: number;
  startLabel: string;
}) {
  const scrub = useScrub(series.values.length);
  const value = scrub.index === null ? series.now : (series.values[scrub.index] ?? null);
  const slot =
    scrub.index === null ? null : slotWindow(end, step, series.values.length, scrub.index);
  const endIso = new Date(end).toISOString();
  return (
    <div className="min-w-0">
      <Figure
        label={slot ? `${label} · ${windowText(slot.start, slot.end)}` : label}
        value={percentWhole(value)}
        detail={detail?.(value)}
        tone={usageTone(value)}
      />
      <LineChart
        series={[{ label, values: series.values, tone: "ink" }]}
        ceiling={1}
        format={percentWhole}
        end={endIso}
        stepSeconds={step}
        startLabel={startLabel}
        summary={`${label}，${startLabel}到現在，目前 ${percentWhole(series.now)}`}
        scrub={scrub}
        height={56}
        readout="none"
        className="mt-3"
      />
    </div>
  );
}

function Network({
  receive,
  transmit,
  end,
  step,
  startLabel,
}: {
  receive: Series;
  transmit: Series;
  end: number;
  step: number;
  startLabel: string;
}) {
  const scrub = useScrub(receive.values.length);
  const at = (series: Series) =>
    scrub.index === null ? series.now : (series.values[scrub.index] ?? null);
  const lines: LineSeries[] = [
    { label: "↓ 接收", values: receive.values, tone: "ink" },
    { label: "↑ 傳送", values: transmit.values, tone: "blue" },
  ];
  return (
    <div className="min-w-0">
      <Figure
        label="網路"
        value={`↓ ${rateText(at(receive))}`}
        detail={`↑ ${rateText(at(transmit))}`}
      />
      <LineChart
        series={lines}
        ceiling={chartCeiling([...receive.values, ...transmit.values])}
        format={rateText}
        end={new Date(end).toISOString()}
        stepSeconds={step}
        startLabel={startLabel}
        summary={`網路，目前接收 ${rateText(receive.now)}、傳送 ${rateText(transmit.now)}`}
        scrub={scrub}
        height={56}
        readout="legend"
        className="mt-3"
      />
    </div>
  );
}
