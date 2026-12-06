import { useEffect, useState, type ReactNode } from "react";
import { sectionSurface } from "@/components/list";
import { Segmented } from "@/components/segmented";
import { cn } from "@/lib/utils";
import { StatusText, type StatusTone } from "@/components/status-text";
import { Button } from "@/components/ui/button";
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
import {
  LIVE_SLOTS,
  LIVE_STEP_SECONDS,
  useLiveSamples,
  type LiveFailure,
  type LiveStatus,
} from "../api/live";
import type { MachineDetail, MetricsSample } from "../api/types";
import { usageDisks } from "../lib/hardware";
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

  const status = showLive ? (
    line && <LiveStatusLine line={line} onRetry={live.retry} />
  ) : !machine.online ? (
    <span className="text-[13px] text-muted-foreground">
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

  return (
    <section aria-labelledby="usage-title" className="mb-6">
      <div className="mb-2 flex min-h-9 flex-wrap items-center gap-x-3 gap-y-1 px-4">
        <h2
          id="usage-title"
          className="text-[13px] leading-[1.4] font-medium text-muted-foreground"
        >
          使用狀況
        </h2>
        {machine.online && (
          <Segmented
            label="時間範圍"
            value={range}
            onChange={setRange}
            options={[
              { value: "live", label: "即時" },
              { value: "24h", label: "24 小時" },
            ]}
          />
        )}
        <span className="min-w-0 basis-full sm:basis-auto sm:flex-1" aria-live="polite">
          {!emptyStatus && status}
        </span>
      </div>
      <div className={cn(sectionSurface, "px-4 py-5 sm:px-5")}>
        {samples.length === 0 ? (
          <div
            aria-live="polite"
            className="flex min-h-28 items-center justify-center py-6 text-center text-[14px] text-muted-foreground"
          >
            {empty}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-x-5 gap-y-6 sm:gap-x-10 sm:gap-y-7 xl:grid-cols-3">
            <Metric
              label="CPU"
              series={series((sample) => sample.cpuPercent / 100)}
              end={end}
              step={step}
              startLabel={startLabel}
            />
            <Metric
              label="記憶體"
              series={series((sample) =>
                memoryTotal ? sample.memoryUsedBytes / memoryTotal : null,
              )}
              detail={(ratio) =>
                memoryTotal && ratio !== null
                  ? `${bytesText(ratio * memoryTotal)} / ${bytesText(memoryTotal)}`
                  : undefined
              }
              end={end}
              step={step}
              startLabel={startLabel}
            />
            {gpus.map((gpu, index) => {
              const label = `GPU ${index}${gpu.model ? ` · ${gpu.model}` : ""}`;
              const memoryText = (used: number | undefined) =>
                used !== undefined && gpu.memoryBytes
                  ? `${bytesText(used)} / ${bytesText(gpu.memoryBytes)}`
                  : undefined;
              const utilization = series((sample) => {
                const value = sample.gpus?.[index]?.utilizationPercent;
                return value === undefined ? null : value / 100;
              });
              // A vGPU reports memory but no utilization: memory used is the headline and the
              // chart (2026-12-07).
              const reported = latest?.gpus?.[index] !== undefined;
              if (reported && utilization.values.every((value) => value === null)) {
                const total = gpu.memoryBytes;
                return (
                  <Metric
                    key={index}
                    label={label}
                    series={series((sample) => {
                      const used = sample.gpus?.[index]?.memoryUsedBytes;
                      return used === undefined || !total ? null : used / total;
                    })}
                    chart={Boolean(total)}
                    toned={false}
                    value={(ratio) => {
                      const used =
                        total && ratio !== null
                          ? ratio * total
                          : latest?.gpus?.[index]?.memoryUsedBytes;
                      return used === undefined ? "—" : bytesText(used);
                    }}
                    detail={() => (
                      <StatusText
                        tone="quiet"
                        label="使用率無法讀取"
                        info={`這張 GPU 不回報使用率（例如虛擬 GPU），這裡顯示已用的顯示記憶體${total ? `，共 ${bytesText(total)}` : ""}。`}
                      />
                    )}
                    end={end}
                    step={step}
                    startLabel={startLabel}
                  />
                );
              }
              return (
                <Metric
                  key={index}
                  label={label}
                  series={utilization}
                  detail={() => memoryText(latest?.gpus?.[index]?.memoryUsedBytes)}
                  end={end}
                  step={step}
                  startLabel={startLabel}
                />
              );
            })}
            {hasNetwork && (
              <Network
                receive={series((sample) => sample.networkRxBytesPerSec)}
                transmit={series((sample) => sample.networkTxBytesPerSec)}
                end={end}
                step={step}
                startLabel={startLabel}
              />
            )}
            {disks.length > 0 && (
              <div className="col-span-full grid gap-3 sm:grid-cols-2 sm:gap-x-10">
                {disks.map((disk) => {
                  const ratio = disk.usedBytes / disk.totalBytes;
                  return (
                    <div key={disk.mount} className="grid gap-1.5">
                      <p className="flex justify-between text-[13px]">
                        <span className="text-muted-foreground">磁碟 {mountLabel(disk.mount)}</span>
                        <span className="tabular-nums">
                          {percentWhole(ratio)} · {bytesText(disk.usedBytes)} /{" "}
                          {bytesText(disk.totalBytes)}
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
      </div>
    </section>
  );
}

function LiveStatusLine({ line, onRetry }: { line: LiveLine; onRetry: () => void }) {
  return (
    <span className="inline-flex max-w-full flex-wrap items-center justify-center gap-x-2 gap-y-1">
      <StatusText label={line.text} tone={line.tone} info={line.info} wrap />
      {line.action && (
        <Button
          variant="ghost"
          size="sm"
          className="h-7 rounded-full px-2.5 text-[13px] text-link"
          onClick={line.action === "reload" ? () => window.location.reload() : onRetry}
        >
          {line.action === "reload" ? "重新整理" : "立即重試"}
        </Button>
      )}
    </span>
  );
}

function Metric({
  label,
  series,
  detail,
  chart = true,
  value: valueText = percentWhole,
  toned = true,
  end,
  step,
  startLabel,
}: {
  label: string;
  series: Series;
  detail?: (value: number | null) => ReactNode;
  chart?: boolean;
  /** The headline and the chart's scale label; a percentage by default. */
  value?: (value: number | null) => string;
  /** Colour the headline when it runs high (not for GPU memory, which jobs fill on purpose). */
  toned?: boolean;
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
        value={valueText(value)}
        detail={detail?.(value)}
        tone={toned ? usageTone(value) : "none"}
        stacked
      />
      {chart && (
        <LineChart
          series={[{ label, values: series.values, tone: "ink" }]}
          ceiling={1}
          format={valueText}
          end={endIso}
          stepSeconds={step}
          startLabel={startLabel}
          summary={`${label}，${startLabel}到現在，目前 ${valueText(series.now)}`}
          scrub={scrub}
          height={56}
          readout="none"
          className="mt-3"
        />
      )}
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
        stacked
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
