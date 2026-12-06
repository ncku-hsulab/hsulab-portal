import { useEffect, useState } from "react";
import { Section, sectionSurface } from "@/components/list";
import { Segmented } from "@/components/segmented";
import { cn } from "@/lib/utils";
import type { StatusTone } from "@/components/status-text";
import { Button } from "@/components/ui/button";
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
import {
  LIVE_SLOTS,
  LIVE_STEP_SECONDS,
  useLiveSamples,
  type LiveFailure,
  type LiveStatus,
} from "../api/live";
import type { MachineDetail, MetricsSample } from "../api/types";
import { coresText, memoryKind, speedText, usageDisks, withVendor } from "../lib/hardware";
import { ChartTile, GpuRows, NetworkTile, rangeStats, type GpuReading } from "./usage-groups";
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

/** Samples into evenly spaced slots ending now; empty slots stay null (the pen lifts), except a
 * single one between two readings. */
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
  // One empty slot between two readings is timing jitter (two samples landed in the slot
  // before it), not an outage: bridge it so the line does not break. Longer gaps stay empty.
  for (let index = 1; index < slots - 1; index++) {
    const before = values[index - 1];
    const after = values[index + 1];
    if (values[index] === null && before != null && after != null && sums[index + 1]!.count)
      values[index] = (before + after) / 2;
  }
  const last = samples.length ? read(samples[samples.length - 1]!) : null;
  return { values, now: last ?? null };
}

const clock = (at: number) =>
  new Date(at).toLocaleTimeString("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

const failureText: Record<LiveFailure, string> = {
  forbidden: "你沒有權限查看這台機器的即時資料",
  busy: "即時資料開啟太頻繁",
  offline: "連不到機器",
  unreadable: "這個頁面讀不懂機器的資料，請重新整理頁面",
};

export type LiveLine = {
  /** One line: what is happening and, when it matters, when it changes. */
  text: string;
  tone: StatusTone;
  /** What the person can do: try now, or reload the page for a newer build. */
  action?: "retry" | "reload";
  /** Behind ⓘ. */
  info?: string;
};

/**
 * The 即時 state in words (2026-12-06: 「希望可以寫得比較清楚一點」). `lastAt` is the newest
 * sample's time, kept on a stall so the chart and its time stay.
 */
export function liveLine(status: LiveStatus, now: number, lastAt: number | null): LiveLine {
  const inSeconds = (at: number | null) =>
    at === null ? "" : `，${Math.max(1, Math.ceil((at - now) / 1000))} 秒後重試`;
  const kept = lastAt === null ? "" : ` · 最後更新 ${clock(lastAt)}`;
  switch (status.kind) {
    case "connecting":
      return { text: "正在連線…", tone: "pending" };
    case "waiting":
      return {
        text: "已連線，等待機器回傳第一筆資料…",
        tone: "pending",
        info: "有人查看時，機器改為每 2 秒回報一次。",
      };
    case "live":
      return { text: "即時更新中", tone: "good", info: "每 2 秒更新一次。" };
    case "stalled":
      return status.cause === "quiet"
        ? {
            text: `機器暫時沒有回傳資料${inSeconds(status.retryAt)}${kept}`,
            tone: "warn",
            action: "retry",
            info: "連線正常，但機器 10 秒內沒有送出資料；可能正忙或網路不穩。",
          }
        : {
            text: `連線中斷${inSeconds(status.retryAt)}${kept}`,
            tone: "warn",
            action: "retry",
          };
    case "failed":
      switch (status.reason) {
        case "forbidden":
          return { text: failureText.forbidden, tone: "bad", action: "retry" };
        case "unreadable":
          return {
            text: failureText.unreadable,
            tone: "bad",
            action: "reload",
            info: "重新整理後仍是這樣，請回報管理員：機器回傳的格式和這個頁面不同。",
          };
        case "busy":
          return {
            text: `${failureText.busy}${inSeconds(status.retryAt)}${kept}`,
            tone: "warn",
            info: "每個帳號每分鐘最多開啟 10 次即時資料；關掉其他分頁裡的這個頁面即可。",
          };
        case "offline":
          return {
            text: `${failureText.offline}${inSeconds(status.retryAt)}${kept}`,
            tone: "warn",
            action: "retry",
            info: "機器可能剛離線，或網路暫時不通。",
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

export function UsagePanel({ machine }: { machine: MachineDetail }) {
  const [range, setRange] = useState<Range>(machine.online ? "live" : "24h");
  const live = useLiveSamples(machine.id, range === "live" && machine.online);
  const counting =
    range === "live" &&
    (live.status.kind === "stalled" || live.status.kind === "failed") &&
    live.status.retryAt !== null;
  const now = useNow(counting ? 1000 : range === "live" ? LIVE_STEP_SECONDS * 1000 : 60_000);
  const [day, retryDay] = useConnect(
    ["metrics", machine.id, "24h"],
    (signal) => getMetrics(machine.id, "24h", signal),
    { enabled: range === "24h" || !machine.online, refreshMs: 60_000 },
  );
  const showLive = range === "live" && machine.online;
  const samples = showLive ? live.samples : day.status === "ready" ? day.value : [];
  const slots = showLive ? LIVE_SLOTS : DAY_SLOTS;
  const step = showLive ? LIVE_STEP_SECONDS : DAY_STEP;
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
    toSlots(samples, read, slots, step, end);
  const line = showLive ? liveLine(live.status, now, lastAt) : null;

  // Connecting and live need no words; only a stall or a failure is spelled out.
  const quiet = live.status.kind === "live" || live.status.kind === "connecting";
  const status = showLive ? (
    line && !quiet && <LiveStatusLine line={line} onRetry={live.retry} />
  ) : !machine.online ? (
    <span className="truncate text-[13px] text-muted-foreground">
      機器離線{lastAt !== null && ` · 最後資料 ${clock(lastAt).slice(0, 5)}`}
    </span>
  ) : day.status === "error" ? (
    <LiveStatusLine
      line={{ text: day.message ?? "讀不到 24 小時的資料", tone: "bad", action: "retry" }}
      onRetry={retryDay}
    />
  ) : null;

  // With nothing drawn yet, the state takes the chart's place instead of a line above it.
  const emptyStatus = samples.length === 0 && (showLive || day.status === "error");
  const empty = showLive
    ? status
    : day.status === "loading"
      ? "正在讀取…"
      : day.status === "error"
        ? status
        : "機器上線後一分鐘內會有資料";

  const frame = { end, step, startLabel };
  const cpu = machine.inventory?.cpu;
  const cpuSeries = series((sample) => sample.cpuPercent / 100);
  const memorySeries = series((sample) =>
    memoryTotal ? sample.memoryUsedBytes / memoryTotal : null,
  );
  const gpuReadings: GpuReading[] = gpus.map((gpu, index) => {
    const utilization = series((sample) => {
      const value = sample.gpus?.[index]?.utilizationPercent;
      return value === undefined ? null : value / 100;
    });
    const memory = series((sample) => sample.gpus?.[index]?.memoryUsedBytes);
    const unknown = utilization.values.every((value) => value === null);
    return {
      utilization,
      memoryUsed: memory.now,
      trend:
        unknown && gpu.memoryBytes
          ? memory.values.map((used) => (used === null ? null : used / gpu.memoryBytes!))
          : utilization.values,
    };
  });
  const receive = series((sample) => sample.networkRxBytesPerSec);
  const transmit = series((sample) => sample.networkTxBytesPerSec);
  const links = (machine.inventory?.interfaces ?? [])
    .filter((link) => link.speedMbps)
    .map((link) => `${link.name} ${speedText(link.speedMbps)}`);

  return (
    <section aria-labelledby="usage-title" className="mb-6">
      {/* One row: the title and, when something is wrong, a muted line on the left; the range
          on the right. A healthy live stream says nothing but the dot in 即時 (2026-12-07). */}
      <div className="mb-1 flex min-h-8 items-center justify-between gap-3 px-4">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id="usage-title" className="shrink-0 text-[15px] leading-[1.35] font-semibold">
            使用狀況
          </h2>
          <span className="flex min-w-0 items-center" aria-live="polite">
            {!emptyStatus && status}
          </span>
        </div>
        {machine.online && (
          <Segmented
            label="時間範圍"
            size="sm"
            value={range}
            onChange={setRange}
            options={[
              {
                value: "live",
                label: (
                  <>
                    {showLive && live.status.kind === "live" && <LiveDot />}
                    即時
                    {showLive && live.status.kind === "live" && (
                      <span className="sr-only">，更新中</span>
                    )}
                  </>
                ),
              },
              { value: "24h", label: "24 小時" },
            ]}
          />
        )}
      </div>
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
                hint={coresText(cpu)}
                series={cpuSeries}
                frame={frame}
                value={percentWhole}
                secondary={() => rangeStats(cpuSeries, percentWhole)}
                axis="wide"
              />
              <ChartTile
                label="記憶體"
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
            <Section caption="網路" footer={links.length ? links.join(" · ") : undefined}>
              <li className="px-4 py-4">
                <NetworkTile
                  receive={receive}
                  transmit={transmit}
                  frame={frame}
                  rate={rateText}
                  ceiling={chartCeiling([...receive.values, ...transmit.values])}
                />
              </li>
            </Section>
          )}
          {disks.length > 0 && (
            <Section caption="磁碟">
              {disks.map((disk) => {
                const ratio = disk.usedBytes / disk.totalBytes;
                return (
                  <li
                    key={disk.mount}
                    className="grid gap-2 border-border/70 px-4 py-3 [&+li]:border-t"
                  >
                    <p className="flex items-baseline justify-between gap-3 text-[13px]">
                      <span className="truncate">{mountLabel(disk.mount)}</span>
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
            </Section>
          )}
        </>
      )}
    </section>
  );
}

function LiveStatusLine({ line, onRetry }: { line: LiveLine; onRetry: () => void }) {
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span
        className={cn(
          "min-w-0 truncate text-[13px]",
          line.tone === "bad" ? "text-destructive" : "text-muted-foreground",
        )}
      >
        {line.text}
      </span>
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
 * for screen readers, after 即時. */
function LiveDot() {
  return (
    <span
      aria-hidden
      className="size-1.5 shrink-0 animate-pulse rounded-full bg-success motion-reduce:animate-none"
    />
  );
}
