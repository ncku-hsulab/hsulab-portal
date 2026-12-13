import { useEffect, useState } from "react";
import { Cpu, HardDrive, MemoryStick } from "lucide-react";
import { ActionRow, Section, sectionSurface } from "@ncku-hsulab/ui/list";
import { text as typography } from "@ncku-hsulab/ui/tokens";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { StatusText, type StatusTone } from "@ncku-hsulab/ui/status-text";
import { Button } from "@ncku-hsulab/ui/button";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { UsageBar } from "@/features/operations/status/charts";
import {
  bytesText,
  chartCeiling,
  mountLabel,
  percentWhole,
  rateText,
  usageTone,
} from "@/features/operations/status/model";
import { getMetrics } from "../api/client";
import { LIVE_SLOTS, LIVE_STEP_SECONDS, useLiveSamples, type LiveStatus } from "../api/live";
import type { MachineDetail, MetricsSample } from "../api/types";
import { coresText, memoryKind, speedText, usageDisks, withVendor } from "../lib/hardware";
import {
  ChartTile,
  GpuRows,
  NetworkTile,
  rangeStats,
  type Detail,
  type GpuReading,
  type InterfaceRow,
} from "./usage-groups";
import { useConnect } from "../lib/query";
import { Glyph } from "../lib/ui";
import { middleEllipsis, splitDisks } from "./usage-disks";

/**
 * Live usage (proposal §4), drawn with the status page's own SVG charts: no chart library,
 * scrubbable by pointer, finger and arrow keys, nothing animated. 即時 is the 2-second
 * stream (5 minutes); 24 小時 is the relay's 60-second ring buffer in 5-minute slots.
 */

export type Range = "live" | "24h";
export type LiveState = ReturnType<typeof useLiveSamples>;
type Series = {
  /** One reading per slot, for the readout; null where there is no reading near it. */
  values: (number | null)[];
  /** What the chart draws: `values` with the joined gaps interpolated, null where the pen lifts. */
  path: (number | null)[];
  now: number | null;
};

const DAY_SLOTS = 288;
const DAY_STEP = 300;
/**
 * The longest time between two readings that the 即時 line still joins: one missed 60-second
 * sample. The history it opens with is 60 s apart and the stream 2 s apart (and a relay may hand
 * on a few at once); a longer silence is an outage and the pen lifts (2026-12-07).
 */
export const LIVE_JOIN_SECONDS = 75;

/**
 * Samples into evenly spaced slots ending now. Two readings at most `joinSeconds` apart are
 * joined: the line runs straight between them, and a slot between them reads the nearer one (the
 * mean, for a single slot: timing jitter put two samples in the slot before it). Longer gaps stay
 * empty: the pen lifts. By default only a single empty slot is joined.
 */
export function toSlots(
  samples: MetricsSample[],
  read: (sample: MetricsSample) => number | null | undefined,
  slots: number,
  stepSeconds: number,
  end: number,
  joinSeconds = 2 * stepSeconds,
): Series {
  const values: (number | null)[] = Array.from({ length: slots }, () => null);
  const sums = Array.from({ length: slots }, () => ({ total: 0, count: 0 }));
  let latest: { at: number; value: number } | null = null;
  let edge: { index: number; value: number } | null = null;
  for (const sample of samples) {
    const value = read(sample);
    if (value === null || value === undefined) continue;
    const at = Date.parse(sample.t);
    if (!latest || at >= latest.at) latest = { at, value };
    const back = Math.floor((end - at) / 1000 / stepSeconds);
    const index = slots - 1 - back;
    // The newest reading before the window: the line enters from the left edge towards it.
    if (index < 0 && (!edge || index > edge.index)) edge = { index, value };
    if (index < 0 || index >= slots) continue;
    sums[index]!.total += value;
    sums[index]!.count++;
  }
  sums.forEach((slot, index) => {
    if (slot.count) values[index] = slot.total / slot.count;
  });
  const path = [...values];
  const join = Math.floor(joinSeconds / stepSeconds);
  let before = edge?.index ?? null;
  let from = edge?.value ?? 0;
  values.forEach((value, index) => {
    if (value === null) return;
    const gap = before === null ? 0 : index - before;
    if (before !== null && gap > 1 && gap <= join) {
      for (let slot = Math.max(0, before + 1); slot < index; slot++) {
        const along = (slot - before) / gap;
        path[slot] = from + (value - from) * along;
        values[slot] = gap === 2 ? (from + value) / 2 : along <= 0.5 ? from : value;
      }
    }
    before = index;
    from = value;
  });
  return { values, path, now: latest?.value ?? null };
}

/** Where an interface is in a sample: its rate; 0 when the sample lists others (idle ones are left
 * out); unknown when the daemon sends no list (before protocol v0.4.1). */
export function interfaceRate(
  sample: MetricsSample,
  name: string,
  direction: "rxBytesPerSec" | "txBytesPerSec",
): number | null {
  if (!sample.interfaces) return null;
  return sample.interfaces.find((entry) => entry.name === name)?.[direction] ?? 0;
}

/**
 * The interfaces to list under 網路: every one that moved bytes in the range, the inventory's
 * (hardware) ones first in its order so rows do not jump, then the rest by traffic. None when
 * fewer than two: one interface is the totals again.
 */
export function interfaceNames(
  samples: readonly MetricsSample[],
  hardware: readonly string[],
  limit = 8,
): string[] {
  const traffic = new Map<string, number>();
  for (const sample of samples)
    for (const entry of sample.interfaces ?? [])
      traffic.set(
        entry.name,
        (traffic.get(entry.name) ?? 0) + entry.rxBytesPerSec + entry.txBytesPerSec,
      );
  const rank = (name: string) => {
    const index = hardware.indexOf(name);
    return index === -1 ? hardware.length : index;
  };
  const names = [...traffic.keys()].sort(
    (a, b) =>
      rank(a) - rank(b) || traffic.get(b)! - traffic.get(a)! || (a < b ? -1 : a > b ? 1 : 0),
  );
  return names.length < 2 ? [] : names.slice(0, limit);
}

/** A load average for the L4 line: two decimals. */
const loadText = (value: number | null) => (value === null ? "—" : value.toFixed(2));

const clock = (at: number) =>
  new Date(at).toLocaleTimeString("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

export type LiveLine = {
  /** A short word or two (DESIGN-LANGUAGE §6): what is wrong, never a countdown or a cause. */
  text: string;
  tone: StatusTone;
  /** Only when it will not recover by itself: try again, or reload for a newer build. */
  action?: "retry" | "reload";
  /** Behind ⓘ: the detail and the last update time. */
  info?: string;
};

/**
 * The 即時 state for the header row. Connecting, waiting and live say nothing (level 0–1: the
 * dot in 即時 is enough). A stall or failure is a short word beside the title, its detail behind
 * ⓘ; a button only when nothing retries on its own.
 */
export function liveLine(status: LiveStatus, lastAt: number | null): LiveLine | null {
  const kept = lastAt === null ? "" : `最後更新 ${clock(lastAt)}。`;
  const retrying = (retryAt: number | null) =>
    retryAt === null ? "已停止自動重試。" : "會自動重新連線。";
  switch (status.kind) {
    case "connecting":
    case "waiting":
    case "live":
      return null;
    case "stalled":
      return {
        text: status.cause === "quiet" ? "資料延遲" : "已中斷",
        tone: "warn",
        action: status.retryAt === null ? "retry" : undefined,
        info:
          (status.cause === "quiet"
            ? "連線正常，但機器 10 秒內沒有送出資料，可能正忙或網路不穩。"
            : "和機器的即時連線中斷了。") +
          retrying(status.retryAt) +
          kept,
      };
    case "failed":
      switch (status.reason) {
        case "forbidden":
          return { text: "無權查看", tone: "bad", info: "你沒有權限查看這台機器的即時資料。" };
        case "unreadable":
          return {
            text: "需要更新",
            tone: "bad",
            action: "reload",
            info: "這個頁面讀不懂機器回傳的資料，重新整理頁面即可。仍是這樣時請回報管理員。",
          };
        case "busy":
          return {
            text: "稍後再試",
            tone: "warn",
            action: status.retryAt === null ? "retry" : undefined,
            info:
              "每個帳號每分鐘最多開啟 10 次即時資料；關掉其他分頁裡的這個頁面即可。" +
              retrying(status.retryAt) +
              kept,
          };
        case "offline":
          return {
            text: "連不到機器",
            tone: "warn",
            action: status.retryAt === null ? "retry" : undefined,
            info: "機器可能剛離線，或網路暫時不通。" + retrying(status.retryAt) + kept,
          };
      }
  }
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

function UsageRange({
  range,
  onChange,
  live,
}: {
  range: Range;
  onChange: (range: Range) => void;
  live: LiveState;
}) {
  const streaming = range === "live" && live.status.kind === "live";
  return (
    <Segmented
      label="資源用量時間範圍"
      size="sm"
      value={range}
      onChange={onChange}
      options={[
        {
          value: "live",
          label: (
            <>
              {streaming && <LiveDot />}
              即時
              {streaming && <span className="sr-only">，更新中</span>}
            </>
          ),
        },
        { value: "24h", label: "24 小時" },
      ]}
    />
  );
}

// Mounted only for viewers with usage access. A different machine gets a fresh stream and samples.
export function UsagePanel({ machine }: { machine: MachineDetail }) {
  const [range, setRange] = useState<Range>("live");
  const showLive = range === "live" && machine.online;
  const live = useLiveSamples(machine.id, showLive);
  const now = useNow(showLive ? LIVE_STEP_SECONDS * 1000 : 60_000);
  const [day, retryDay] = useConnect(
    ["metrics", machine.id, "24h"],
    (signal) => getMetrics(machine.id, "24h", signal),
    { enabled: !showLive, refreshMs: 60_000 },
  );
  const samples = showLive ? live.samples : day.status === "ready" ? day.value : [];
  const slots = showLive ? LIVE_SLOTS : DAY_SLOTS;
  const step = showLive ? LIVE_STEP_SECONDS : DAY_STEP;
  // Samples are in time order (the live hook merges its history and the stream by time).
  const lastAt = samples.length ? Date.parse(samples[samples.length - 1]!.t) : null;
  const end = machine.online ? now : (lastAt ?? now);
  const startLabel = showLive ? "5 分鐘前" : "24 小時前";
  const memoryTotal = machine.inventory?.memory?.totalBytes ?? null;
  const gpus = machine.inventory?.gpus ?? [];
  const latest = samples[samples.length - 1];
  const disks = usageDisks(latest?.disks ?? [], machine.inventory?.disks ?? []);
  // A machine always moves some bytes (hsulabd talks to the relay), so all zeros means the
  // daemon does not measure it (before 2026-12-06): no chart rather than a flat false line.
  const hasNetwork = samples.some(
    (sample) => (sample.networkRxBytesPerSec ?? 0) > 0 || (sample.networkTxBytesPerSec ?? 0) > 0,
  );
  const series = (read: (sample: MetricsSample) => number | null | undefined) =>
    toSlots(samples, read, slots, step, end, showLive ? LIVE_JOIN_SECONDS : undefined);
  const line = showLive ? liveLine(live.status, lastAt) : null;

  const status = showLive ? (
    line && <LiveStatusLine line={line} onRetry={live.retry} />
  ) : !machine.online && day.status !== "error" ? (
    <StatusText
      label="離線"
      tone="quiet"
      info={lastAt !== null ? `機器離線，最後資料 ${clock(lastAt).slice(0, 5)}。` : "機器離線。"}
    />
  ) : day.status === "error" ? (
    <LiveStatusLine
      line={{
        text: "讀取失敗",
        tone: "bad",
        action: "retry",
        info: day.message ?? "讀不到 24 小時的資料。",
      }}
      onRetry={retryDay}
    />
  ) : null;

  // With nothing drawn yet, the state takes the chart's place instead of a line above it.
  const emptyStatus = samples.length === 0 && (showLive || day.status === "error");
  const empty = showLive ? (
    (status ?? <PendingIndicator pending label="正在接收即時用量" />)
  ) : day.status === "loading" ? (
    // A small spinner in the chart's place, only past 300 ms (DESIGN.md §6.1).
    <PendingIndicator pending label="正在讀取用量" />
  ) : day.status === "error" ? (
    status
  ) : machine.online ? (
    "正在等待機器回報用量"
  ) : (
    "最近 24 小時沒有用量資料"
  );

  const frame = { end, step, startLabel };
  const cpu = machine.inventory?.cpu;
  const cpuSeries = series((sample) => sample.cpuPercent / 100);
  const memorySeries = series((sample) =>
    memoryTotal ? sample.memoryUsedBytes / memoryTotal : null,
  );
  // L4 under CPU and 記憶體: load average; file cache and swap. Each only when the daemon sends
  // it (protocol v0.4.1); a machine without swap (total 0) says nothing about swap.
  const loads = [
    series((sample) => sample.load1),
    series((sample) => sample.load5),
    series((sample) => sample.load15),
  ];
  const cache = series((sample) => sample.memoryCacheBytes);
  const swapUsed = series((sample) => sample.swapUsedBytes);
  const swapTotal = series((sample) => sample.swapTotalBytes || null);
  const known = (line: Series) => line.now !== null || line.values.some((value) => value !== null);
  const at = (line: Series, slot: number | null) =>
    slot === null ? line.now : (line.values[slot] ?? null);
  const cpuDetails = (slot: number | null): Detail[] =>
    known(loads[0]!)
      ? [
          {
            label: "負載",
            spoken: "1、5、15 分鐘平均負載",
            values: loads.map((line) => loadText(at(line, slot))),
            join: ", ",
            info: "過去 1、5、15 分鐘平均有多少工作在等 CPU；數字接近核心數代表滿載。",
          },
        ]
      : [];
  const memoryDetails = (slot: number | null): Detail[] => {
    const out: Detail[] = [];
    if (known(cache)) out.push({ label: "快取", values: [bytesText(at(cache, slot))] });
    if (known(swapTotal)) {
      const total = at(swapTotal, slot) ?? swapTotal.now;
      out.push({ label: "Swap", values: [bytesText(at(swapUsed, slot)), bytesText(total)] });
    }
    return out;
  };
  const hasDetails = known(loads[0]!) || known(cache) || known(swapTotal);
  const gpuReadings: GpuReading[] = gpus.map((gpu, index) => {
    const utilization = series((sample) => {
      const value = sample.gpus?.[index]?.utilizationPercent;
      return value === undefined ? null : value / 100;
    });
    const memory = series((sample) => sample.gpus?.[index]?.memoryUsedBytes);
    const unknown = utilization.values.every((value) => value === null);
    const current = latest?.gpus?.[index];
    return {
      utilization,
      memoryUsed: memory.now,
      temperature: current?.temperatureCelsius ?? null,
      power: current?.powerWatts ?? null,
      powerLimit: current?.powerLimitWatts ?? null,
      clock: current?.smClockMhz ?? null,
      trend:
        unknown && gpu.memoryBytes
          ? memory.path.map((used) => (used === null ? null : used / gpu.memoryBytes!))
          : utilization.path,
    };
  });
  const receive = series((sample) => sample.networkRxBytesPerSec);
  const transmit = series((sample) => sample.networkTxBytesPerSec);
  const hardware = machine.inventory?.interfaces ?? [];
  const interfaces: InterfaceRow[] = interfaceNames(
    samples,
    hardware.map((link) => link.name),
  ).map((name) => {
    const speed = hardware.find((link) => link.name === name)?.speedMbps;
    return {
      name,
      speed: speed ? speedText(speed) : undefined,
      receive: series((sample) => interfaceRate(sample, name, "rxBytesPerSec")),
      transmit: series((sample) => interfaceRate(sample, name, "txBytesPerSec")),
    };
  });
  // Link speeds sit in the footer unless the per-interface rows already show them.
  const links = interfaces.length
    ? []
    : hardware
        .filter((link) => link.speedMbps)
        .map((link) => `${link.name} ${speedText(link.speedMbps)}`);

  return (
    <section aria-label="資源用量" className="mb-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className={typography.headline}>資源用量</h2>
        {machine.online ? (
          <UsageRange range={range} onChange={setRange} live={live} />
        ) : (
          <span className="text-[13px] text-muted-foreground">最近 24 小時</span>
        )}
      </div>
      {!emptyStatus && status && (
        <div className="mb-3 flex min-h-7 min-w-0 items-center px-4" aria-live="polite">
          {status}
        </div>
      )}
      {samples.length === 0 ? (
        <div
          aria-live="polite"
          className={cn(
            sectionSurface,
            "flex min-h-28 items-center justify-center px-4 py-6 text-center text-[14px] text-muted-foreground",
          )}
        >
          {empty}
        </div>
      ) : (
        <>
          <Section caption="處理器與記憶體" footer={withVendor(cpu?.vendor, cpu?.model)}>
            <li className="grid gap-6 px-4 py-4 sm:grid-cols-2 sm:gap-x-8">
              <ChartTile
                label="CPU"
                icon={Cpu}
                hint={coresText(cpu)}
                series={cpuSeries}
                frame={frame}
                value={percentWhole}
                secondary={() => rangeStats(cpuSeries, percentWhole)}
                details={hasDetails ? cpuDetails : undefined}
                axis="wide"
              />
              <ChartTile
                label="記憶體"
                icon={MemoryStick}
                hint={memoryKind(machine.inventory?.memory)}
                series={memorySeries}
                frame={frame}
                value={(ratio) =>
                  memoryTotal && ratio !== null ? bytesText(ratio * memoryTotal) : "—"
                }
                secondary={(ratio) =>
                  memoryTotal
                    ? `/ ${bytesText(memoryTotal)}${ratio !== null ? ` · ${percentWhole(ratio)}` : ""}`
                    : undefined
                }
                details={hasDetails ? memoryDetails : undefined}
                axis="always"
              />
            </li>
          </Section>
          {gpus.length > 0 && (
            <Section caption="GPU">
              <GpuRows gpus={gpus} readings={gpuReadings} />
            </Section>
          )}
          {hasNetwork && (
            <Section
              caption="主機網路流量"
              info="顯示主機網路介面的收發量。要看個別機器之間的 Mesh 流量，請開啟網路地圖。"
              footer={links.length ? links.join(" · ") : undefined}
            >
              <li className="px-4 py-4">
                <NetworkTile
                  receive={receive}
                  transmit={transmit}
                  frame={frame}
                  rate={rateText}
                  ceiling={chartCeiling([...receive.values, ...transmit.values])}
                  interfaces={interfaces}
                />
              </li>
            </Section>
          )}
          {disks.length > 0 && (
            <Section
              caption="磁碟"
              info="容器與編排系統的掛載點（kubelet、CSI、容器映像層）預設收起，按「顯示全部」查看。"
            >
              <DiskRows disks={disks} />
            </Section>
          )}
        </>
      )}
    </section>
  );
}

/**
 * One row per disk: the mount (cut in the middle when long, its full path in the tooltip), the
 * use and the bar. Container and orchestrator mounts sit behind 「顯示全部」.
 */
function DiskRows({
  disks,
}: {
  disks: { mount: string; usedBytes: number; totalBytes: number }[];
}) {
  const [all, setAll] = useState(false);
  const { own, hidden } = splitDisks(disks);
  const shown = all ? disks : own;
  return (
    <>
      {shown.map((disk) => {
        const ratio = disk.usedBytes / disk.totalBytes;
        const label = mountLabel(disk.mount);
        return (
          <li
            key={disk.mount}
            className="grid min-w-0 gap-2 border-border/70 px-4 py-3 [&+li]:border-t"
          >
            <p className="flex min-w-0 items-baseline justify-between gap-3 text-[13px]">
              <span className="flex min-w-0 items-center gap-2">
                <Glyph icon={HardDrive} className="size-4" />
                <span className="min-w-0 truncate" title={label}>
                  {middleEllipsis(label)}
                </span>
              </span>
              <span className="shrink-0 text-muted-foreground tabular-nums">
                <span className="font-medium text-foreground">{percentWhole(ratio)}</span>
                {" · "}
                {bytesText(disk.usedBytes)} / {bytesText(disk.totalBytes)}
              </span>
            </p>
            <UsageBar value={ratio} tone={usageTone(ratio)} />
          </li>
        );
      })}
      {hidden > 0 && (
        <ActionRow
          label={all ? "收合容器掛載點" : `顯示全部（另 ${hidden} 個）`}
          onClick={() => setAll((value) => !value)}
        />
      )}
    </>
  );
}

function LiveStatusLine({ line, onRetry }: { line: LiveLine; onRetry: () => void }) {
  return (
    <span className="flex min-w-0 items-center gap-2">
      <StatusText label={line.text} tone={line.tone} info={line.info} />
      {line.action && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 shrink-0 rounded-full px-2 text-[13px] text-link"
          onClick={line.action === "reload" ? () => window.location.reload() : onRetry}
        >
          {line.action === "reload" ? "重新整理" : "重試"}
        </Button>
      )}
    </span>
  );
}

/** The live stream is flowing: a small pulse in 即時, still under reduced motion. The words are
 * for screen readers, after 即時. The segment's label lays the dot and the text out in a row. */
function LiveDot() {
  return (
    <span
      aria-hidden
      className="size-1.5 shrink-0 animate-pulse rounded-full bg-success motion-reduce:animate-none"
    />
  );
}
