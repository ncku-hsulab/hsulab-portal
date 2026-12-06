import type { ReactNode } from "react";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import {
  LineChart,
  seriesKey,
  Sparkline,
  UsageBar,
  useScrub,
  type LineSeries,
} from "@/features/operations/status/charts";
import {
  bytesText,
  percentWhole,
  slotWindow,
  usageTone,
  windowText,
} from "@/features/operations/status/model";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { Inventory } from "../api/types";
import { gpuModels, seriesStats, splitUnit } from "../lib/usage";

/*
 * The groups of 使用狀況 (2026-12-07): 處理器與記憶體, GPU, 網路, 磁碟, each its own inset
 * group. One type scale everywhere: the reading large with its unit smaller, secondary values
 * muted on the same baseline; charts 64 px high, the time axis once per group where it fits.
 */

export type Series = { values: (number | null)[]; now: number | null };
export type ChartFrame = { end: number; step: number; startLabel: string };

const CHART_HEIGHT = 64;

/** A label, then the reading: 「54.1」 large, 「GiB」 smaller, the rest muted beside it. */
export function Reading({
  label,
  hint,
  dot,
  value,
  secondary,
  tone = "none",
}: {
  label: ReactNode;
  /** Muted text after the label (「32 核心 · 64 執行緒」). */
  hint?: ReactNode;
  /** A series key before the label, for a chart with two lines. */
  dot?: keyof typeof seriesKey;
  value: string;
  secondary?: ReactNode;
  tone?: "none" | "warn" | "bad";
}) {
  const { number, unit } = splitUnit(value);
  return (
    <div className="min-w-0">
      <p className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
        {dot && <span aria-hidden className={cn("size-2 shrink-0 rounded-full", seriesKey[dot])} />}
        <span className="shrink-0">{label}</span>
        {hint && <span className="min-w-0 truncate text-muted-foreground/80">· {hint}</span>}
      </p>
      <p className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 tabular-nums">
        <span
          className={cn(
            "text-[22px] leading-none font-semibold tracking-tight",
            tone === "warn" && "text-warning",
            tone === "bad" && "text-destructive",
          )}
        >
          {number}
          {unit && (
            <span className="ml-0.5 text-[13px] font-medium tracking-normal text-muted-foreground">
              {unit}
            </span>
          )}
        </span>
        {secondary && (
          <span className="min-w-0 truncate text-[13px] text-muted-foreground">{secondary}</span>
        )}
      </p>
    </div>
  );
}

const highTone = (ratio: number | null) => {
  const tone = usageTone(ratio);
  return tone === "warn" || tone === "bad" ? tone : "none";
};

/** One reading over its chart; the reading follows the pointer while it scrubs the chart. */
export function ChartTile({
  label,
  hint,
  series,
  frame,
  value,
  secondary,
  axis,
}: {
  label: string;
  hint?: ReactNode;
  /** Ratios, 0–1. */
  series: Series;
  frame: ChartFrame;
  value: (ratio: number | null) => string;
  /** Beside the reading; replaced by the slot's time while scrubbing. */
  secondary?: (ratio: number | null) => ReactNode;
  axis: "always" | "wide";
}) {
  const scrub = useScrub(series.values.length);
  const at = scrub.index === null ? series.now : (series.values[scrub.index] ?? null);
  const slot =
    scrub.index === null
      ? null
      : slotWindow(frame.end, frame.step, series.values.length, scrub.index);
  return (
    <div className="min-w-0">
      <Reading
        label={label}
        hint={hint}
        value={value(at)}
        secondary={slot ? windowText(slot.start, slot.end) : secondary?.(at)}
        tone={highTone(at)}
      />
      <LineChart
        series={[{ label, values: series.values, tone: "ink" }]}
        ceiling={1}
        format={percentWhole}
        end={new Date(frame.end).toISOString()}
        stepSeconds={frame.step}
        startLabel={frame.startLabel}
        summary={`${label}，${frame.startLabel}到現在，目前 ${value(series.now)}`}
        scrub={scrub}
        height={CHART_HEIGHT}
        readout="none"
        axis={axis}
        className="mt-4"
      />
    </div>
  );
}

/** 「平均 31% · 最高 58%」 over the chart's range. */
export function rangeStats(series: Series, format: (ratio: number) => string) {
  const stats = seriesStats(series.values);
  return stats ? `平均 ${format(stats.mean)} · 最高 ${format(stats.peak)}` : undefined;
}

export type GpuReading = {
  /** 0–1, null when the GPU does not report it. */
  utilization: Series;
  memoryUsed: number | null;
  /** Utilization, or memory used / total when utilization is unknown: the sparkline. */
  trend: (number | null)[];
};

const UNKNOWN_INFO = "這張 GPU 不回報使用率（例如虛擬 GPU），只顯示已用的顯示記憶體。";

/** The GPU group's body: the models, a summary, then one compact row per GPU. */
export function GpuRows({ gpus, readings }: { gpus: Inventory["gpus"]; readings: GpuReading[] }) {
  const models = gpuModels(gpus);
  const mixed = models.length > 1;
  const known = readings
    .map((reading) => reading.utilization.now)
    .filter((value): value is number => value !== null);
  const used = readings.reduce((sum, reading) => sum + (reading.memoryUsed ?? 0), 0);
  const total = gpus.reduce((sum, gpu) => sum + (gpu.memoryBytes ?? 0), 0);
  const average = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
  return (
    <>
      <li className="grid gap-4 px-4 py-4">
        <div className="grid gap-0.5 text-[13px]">
          {models.map((model) => (
            <p key={model.label} className="text-pretty">
              {model.count > 1 && <span className="tabular-nums">{model.count} × </span>}
              {model.label}
              {mixed && (
                <span className="text-muted-foreground tabular-nums">
                  {" "}
                  · GPU {model.indexes.join("、")}
                </span>
              )}
            </p>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-x-8">
          <Reading
            label={readings.length > 1 ? "平均使用率" : "使用率"}
            value={percentWhole(average)}
            secondary={
              known.length < readings.length && (
                <StatusText
                  tone="quiet"
                  label={known.length ? "部分無法讀取" : "無法讀取"}
                  info={UNKNOWN_INFO}
                />
              )
            }
            tone={highTone(average)}
          />
          {/* Unified memory (Apple) has no VRAM of its own: no reading rather than 0 B. */}
          {(total > 0 || readings.some((reading) => (reading.memoryUsed ?? 0) > 0)) && (
            <Reading
              label="顯示記憶體"
              value={bytesText(used)}
              secondary={total ? `/ ${bytesText(total)}` : undefined}
            />
          )}
        </div>
      </li>
      {gpus.map((gpu, index) => {
        const reading = readings[index];
        const utilization = reading?.utilization.now ?? null;
        const memory = reading?.memoryUsed ?? null;
        const ratio = memory !== null && gpu.memoryBytes ? memory / gpu.memoryBytes : null;
        return (
          <li
            key={index}
            className="grid grid-cols-[3rem_2.75rem_minmax(0,1fr)_3rem] items-center gap-x-3 border-t border-border/70 px-4 py-2.5 sm:grid-cols-[3.25rem_3rem_minmax(0,1fr)_6rem] lg:grid-cols-[3.5rem_3rem_minmax(0,18rem)_minmax(0,1fr)] lg:gap-x-5"
          >
            <span className="text-[13px] text-muted-foreground tabular-nums">GPU {index}</span>
            <span
              className={cn(
                "text-right text-[15px] font-semibold tabular-nums",
                highTone(utilization) === "warn" && "text-warning",
                highTone(utilization) === "bad" && "text-destructive",
                utilization === null && "font-normal text-muted-foreground",
              )}
              aria-label={utilization === null ? "使用率無法讀取" : undefined}
            >
              {percentWhole(utilization)}
            </span>
            <span className="grid min-w-0 gap-1">
              <UsageBar value={ratio} tone="none" />
              <span className="truncate text-[12px] text-muted-foreground tabular-nums">
                {memory !== null && gpu.memoryBytes
                  ? `${bytesText(memory)} / ${bytesText(gpu.memoryBytes)}`
                  : memory
                    ? bytesText(memory)
                    : "—"}
              </span>
            </span>
            <Sparkline
              values={reading?.trend ?? []}
              ceiling={1}
              className="h-7 w-full text-success"
            />
          </li>
        );
      })}
    </>
  );
}

/** 網路: 接收 and 傳送 with their keys, one chart with both lines. */
export function NetworkTile({
  receive,
  transmit,
  frame,
  rate,
  ceiling,
}: {
  receive: Series;
  transmit: Series;
  frame: ChartFrame;
  rate: (bytesPerSecond: number | null) => string;
  ceiling: number;
}) {
  const scrub = useScrub(receive.values.length);
  const at = (series: Series) =>
    scrub.index === null ? series.now : (series.values[scrub.index] ?? null);
  const slot =
    scrub.index === null
      ? null
      : slotWindow(frame.end, frame.step, receive.values.length, scrub.index);
  const peak = (series: Series) => {
    const stats = seriesStats(series.values);
    return stats ? `最高 ${rate(stats.peak)}` : undefined;
  };
  const lines: LineSeries[] = [
    { label: "接收", values: receive.values, tone: "green" },
    { label: "傳送", values: transmit.values, tone: "blue" },
  ];
  return (
    <div className="min-w-0">
      <div className="grid grid-cols-2 gap-x-8">
        <Reading
          label="接收"
          dot="green"
          value={rate(at(receive))}
          secondary={slot ? windowText(slot.start, slot.end) : peak(receive)}
        />
        <Reading
          label="傳送"
          dot="blue"
          value={rate(at(transmit))}
          secondary={slot ? undefined : peak(transmit)}
        />
      </div>
      <LineChart
        series={lines}
        ceiling={ceiling}
        format={rate}
        end={new Date(frame.end).toISOString()}
        stepSeconds={frame.step}
        startLabel={frame.startLabel}
        summary={`網路，目前接收 ${rate(receive.now)}、傳送 ${rate(transmit.now)}`}
        scrub={scrub}
        height={CHART_HEIGHT}
        readout="none"
        className="mt-4"
      />
    </div>
  );
}
