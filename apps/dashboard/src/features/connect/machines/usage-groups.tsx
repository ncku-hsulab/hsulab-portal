import { Fragment, type ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Footnote } from "@ncku-hsulab/ui/list";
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
import { Glyph } from "../lib/ui";

/*
 * The groups of 使用狀況 (2026-12-07): 處理器與記憶體, GPU, 網路, 磁碟, each its own inset
 * group. One type scale everywhere: the reading large with its unit smaller, secondary values
 * muted on the same baseline; charts 64 px high, the time axis once per group where it fits.
 */

export type Series = {
  /** The readout per slot. */
  values: (number | null)[];
  /** What the chart draws (joined gaps interpolated); `values` when not given. */
  path?: (number | null)[];
  now: number | null;
};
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

/**
 * L4 readings under a tile's reading (「負載 1.52, 1.80, 2.01」): muted like the reading's
 * secondary text, units a step smaller. An unknown value at a slot reads 「—」.
 */
export type Detail = {
  label: string;
  values: string[];
  /** Between the values; 「 / 」 by default (「1.20 GiB / 8.00 GiB」). */
  join?: string;
  /** For screen readers, in place of the label (「1、5、15 分鐘平均負載」). */
  spoken?: string;
  /** The ⓘ, after the line's last value (one per line: the first detail that has one). */
  info?: string;
};

export function DetailLine({ details, className }: { details: Detail[]; className?: string }) {
  const explained = details.find((detail) => detail.info);
  // Inline rather than flex, so the Footnote's ⓘ follows the last value like a word.
  return (
    <Footnote
      info={explained?.info}
      infoLabel={explained ? (explained.spoken ?? explained.label) : undefined}
      className={cn("mt-0 min-h-5 px-0 leading-5 tabular-nums", className)}
    >
      {details.map((detail, place) => (
        <span
          key={detail.label}
          className={cn("inline-block whitespace-nowrap", place < details.length - 1 && "mr-4")}
        >
          {detail.spoken ? (
            <>
              <span aria-hidden>{detail.label}</span>
              <span className="sr-only">{detail.spoken}</span>
            </>
          ) : (
            detail.label
          )}{" "}
          {detail.values.map((value, index) => {
            const { number, unit } = splitUnit(value);
            return (
              <Fragment key={index}>
                {index > 0 && (detail.join ?? " / ")}
                {number}
                {unit && <span className="ml-0.5 text-[11px]">{unit}</span>}
              </Fragment>
            );
          })}
        </span>
      ))}
    </Footnote>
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
  details,
  axis,
  icon,
}: {
  label: string;
  /** A quiet glyph before the label (Glyph): what the card reads. */
  icon?: LucideIcon;
  hint?: ReactNode;
  /** Ratios, 0–1. */
  series: Series;
  frame: ChartFrame;
  value: (ratio: number | null) => string;
  /** Beside the reading; replaced by the slot's time while scrubbing. */
  secondary?: (ratio: number | null) => ReactNode;
  /**
   * L4 readings under the reading, at the scrubbed slot (null: now). Given to both tiles of a
   * row when either has some, so the charts stay level; an empty line takes no room on phones.
   */
  details?: (slot: number | null) => Detail[];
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
        label={
          icon ? (
            <span className="inline-flex items-center gap-1.5">
              <Glyph icon={icon} className="size-4" />
              {label}
            </span>
          ) : (
            label
          )
        }
        hint={hint}
        value={value(at)}
        secondary={slot ? windowText(slot.start, slot.end) : secondary?.(at)}
        tone={highTone(at)}
      />
      {details && <TileDetails details={details(scrub.index)} />}
      <LineChart
        series={[{ label, values: series.values, path: series.path, tone: "ink" }]}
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

function TileDetails({ details }: { details: Detail[] }) {
  if (!details.length) return <div aria-hidden className="mt-1.5 hidden h-5 sm:block" />;
  return <DetailLine details={details} className="mt-1.5" />;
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
  /** The latest readings; null when the GPU does not report them (a vGPU's [N/A], Apple). */
  temperature: number | null;
  power: number | null;
  powerLimit: number | null;
  clock: number | null;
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
  const unknown = known.length === 0;
  const hasMemory = total > 0 || readings.some((reading) => (reading.memoryUsed ?? 0) > 0);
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
          {/* No GPU reports utilization (a MIG-backed vGPU): memory is the reading, and the
              unknown is one quiet L4 line under it rather than a lone 「—」 (DESIGN.md §6). */}
          {!unknown && (
            <Reading
              label={readings.length > 1 ? "平均使用率" : "使用率"}
              value={percentWhole(average)}
              secondary={
                known.length < readings.length && (
                  <StatusText tone="quiet" label="部分無法讀取" info={UNKNOWN_INFO} />
                )
              }
              tone={highTone(average)}
            />
          )}
          {/* Unified memory (Apple) has no VRAM of its own: no reading rather than 0 B. */}
          {hasMemory && (
            <Reading
              label="顯示記憶體"
              value={bytesText(used)}
              secondary={total ? `/ ${bytesText(total)}` : undefined}
            />
          )}
        </div>
        {unknown && (
          <p className="-mt-2 text-[13px]">
            <StatusText tone="quiet" label="使用率無法讀取" info={UNKNOWN_INFO} />
          </p>
        )}
      </li>
      {gpus.map((gpu, index) => {
        const reading = readings[index];
        const utilization = reading?.utilization.now ?? null;
        const memory = reading?.memoryUsed ?? null;
        const ratio = memory !== null && gpu.memoryBytes ? memory / gpu.memoryBytes : null;
        return (
          <li
            key={index}
            className={cn(
              "grid items-center gap-x-3 border-t border-border/70 px-4 py-2.5 lg:gap-x-5",
              unknown
                ? "grid-cols-[3rem_minmax(0,1fr)_3rem] sm:grid-cols-[3.25rem_minmax(0,1fr)_6rem] lg:grid-cols-[3.5rem_minmax(0,18rem)_minmax(0,1fr)]"
                : "grid-cols-[3rem_2.75rem_minmax(0,1fr)_3rem] sm:grid-cols-[3.25rem_3rem_minmax(0,1fr)_6rem] lg:grid-cols-[3.5rem_3rem_minmax(0,18rem)_minmax(0,1fr)]",
            )}
          >
            <span className="text-[13px] text-muted-foreground tabular-nums">GPU {index}</span>
            {!unknown && (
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
            )}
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
            {reading && <GpuSensors reading={reading} start={unknown ? 2 : 3} />}
          </li>
        );
      })}
    </>
  );
}

/** 「64 °C · 312 / 450 W · 2520 MHz」 under the memory bar; what the GPU does not report is left
 * out, and nothing at all when it reports none of them. */
function GpuSensors({ reading, start }: { reading: GpuReading; start: 2 | 3 }) {
  const whole = (value: number) => String(Math.round(value));
  const parts: { key: string; spoken: string; values: string[]; unit: string }[] = [];
  if (reading.temperature !== null)
    parts.push({ key: "t", spoken: "溫度", values: [whole(reading.temperature)], unit: "°C" });
  if (reading.power !== null)
    parts.push({
      key: "p",
      spoken: reading.powerLimit !== null ? "功耗／上限" : "功耗",
      values:
        reading.powerLimit !== null
          ? [whole(reading.power), whole(reading.powerLimit)]
          : [whole(reading.power)],
      unit: "W",
    });
  if (reading.clock !== null)
    parts.push({ key: "c", spoken: "時脈", values: [whole(reading.clock)], unit: "MHz" });
  if (!parts.length) return null;
  return (
    <span
      className={cn(
        "col-span-2 flex flex-wrap gap-x-2 text-[12px] leading-4 text-muted-foreground tabular-nums",
        start === 2 ? "col-start-2" : "col-start-3",
      )}
    >
      {parts.map((part, index) => (
        <span key={part.key} className="whitespace-nowrap">
          {index > 0 && <span aria-hidden>· </span>}
          <span className="sr-only">{part.spoken} </span>
          {part.values.join(" / ")}
          <span className="ml-0.5 text-[10px]">{part.unit}</span>
        </span>
      ))}
    </span>
  );
}

export type InterfaceRow = {
  name: string;
  /** Link speed (「2.5 Gb/s」), L4: dropped on phones. */
  speed?: string;
  receive: Series;
  transmit: Series;
};

/** 網路: 接收 and 傳送 with their keys, one chart with both lines. */
export function NetworkTile({
  receive,
  transmit,
  frame,
  rate,
  ceiling,
  interfaces = [],
}: {
  receive: Series;
  transmit: Series;
  frame: ChartFrame;
  rate: (bytesPerSecond: number | null) => string;
  ceiling: number;
  /** Per interface, under the chart; follows the scrubbed slot like the totals. */
  interfaces?: InterfaceRow[];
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
    { label: "接收", values: receive.values, path: receive.path, tone: "green" },
    { label: "傳送", values: transmit.values, path: transmit.path, tone: "blue" },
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
      {interfaces.length > 0 && (
        <table className="mt-4 w-full table-fixed text-[13px] tabular-nums">
          <caption className="sr-only">各網路介面</caption>
          <thead className="text-[12px] text-muted-foreground">
            <tr>
              <th scope="col" className="pb-1.5 text-left font-normal">
                介面
              </th>
              <KeyHeader dot="green" label="接收" />
              <KeyHeader dot="blue" label="傳送" />
            </tr>
          </thead>
          <tbody>
            {interfaces.map((row) => (
              <tr key={row.name} className="border-t border-border/70">
                <th scope="row" className="py-2 pr-3 text-left font-normal">
                  <span className="block truncate">
                    {row.name}
                    {row.speed && (
                      <span className="hidden text-muted-foreground sm:inline"> · {row.speed}</span>
                    )}
                  </span>
                </th>
                <RateCell text={rate(at(row.receive))} />
                <RateCell text={rate(at(row.transmit))} />
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function KeyHeader({ dot, label }: { dot: keyof typeof seriesKey; label: string }) {
  return (
    <th scope="col" className="pb-1.5 text-right font-normal">
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", seriesKey[dot])} />
        {label}
      </span>
    </th>
  );
}

/** A rate in the per-interface table: the number, its unit a step smaller and muted. */
function RateCell({ text }: { text: string }) {
  const { number, unit } = splitUnit(text);
  return (
    <td className="w-[5.75rem] py-2 text-right whitespace-nowrap sm:w-32">
      {number}
      {unit && <span className="ml-0.5 text-[11px] text-muted-foreground">{unit}</span>}
    </td>
  );
}
