import type { ServiceSummary } from "./client";

/** Words and tones for the status page; pure so they can be tested without a browser. */

export type Tone = "good" | "warn" | "bad" | "none";

export const stateLabel: Record<ServiceSummary["state"], string> = {
  up: "正常",
  down: "無法連線",
  unknown: "尚無資料",
};
export const stateTone: Record<ServiceSummary["state"], Tone> = {
  up: "good",
  down: "bad",
  unknown: "none",
};

/** One line for the top of the page. */
export function overallSummary(services: readonly Pick<ServiceSummary, "state">[]): {
  text: string;
  tone: Tone;
} {
  const down = services.filter((service) => service.state === "down").length;
  const unknown = services.filter((service) => service.state === "unknown").length;
  if (services.length === 0) return { text: "沒有要監控的服務", tone: "none" };
  if (down > 0) return { text: `${down} 個服務異常`, tone: "bad" };
  if (unknown === services.length) return { text: "尚未收到檢查結果", tone: "none" };
  if (unknown > 0) return { text: `其餘正常，${unknown} 個尚無資料`, tone: "good" };
  return { text: "全部正常", tone: "good" };
}

/** Rounded down so 99.996% never reads as a perfect 100%. */
export function percent(ratio: number | null): string {
  if (ratio === null) return "—";
  if (ratio >= 1) return "100%";
  return `${(Math.floor(ratio * 10_000) / 100).toFixed(2)}%`;
}

export function percentWhole(ratio: number | null): string {
  return ratio === null ? "—" : `${Math.round(ratio * 100)}%`;
}

export function slotTone(value: number | null): Tone {
  if (value === null) return "none";
  if (value >= 1) return "good";
  return value >= 0.95 ? "warn" : "bad";
}

export function latencyText(ms: number | null): string {
  if (ms === null) return "—";
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
}

export function durationText(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} 分鐘`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return minutes % 60 ? `${hours} 小時 ${minutes % 60} 分` : `${hours} 小時`;
  const days = Math.floor(hours / 24);
  return hours % 24 ? `${days} 天 ${hours % 24} 小時` : `${days} 天`;
}

/** Days until the certificate expires; warn within two weeks. */
export function certificate(expiresAt: string | null, now: number): { text: string; tone: Tone } {
  if (!expiresAt) return { text: "—", tone: "none" };
  const days = Math.floor((Date.parse(expiresAt) - now) / 86_400_000);
  if (days < 0) return { text: "已過期", tone: "bad" };
  return { text: days === 0 ? "今天到期" : `${days} 天後到期`, tone: days <= 14 ? "warn" : "good" };
}

/** Resource use: warn from 80%, alarm from 90%. */
export function usageTone(ratio: number | null): Tone {
  if (ratio === null) return "none";
  return ratio >= 0.9 ? "bad" : ratio >= 0.8 ? "warn" : "good";
}

/** The latency chart's scale: a round ceiling above the highest point. */
export function chartCeiling(values: readonly (number | null)[]): number {
  const highest = Math.max(0, ...values.filter((value): value is number => value !== null));
  if (highest === 0) return 100;
  const magnitude = 10 ** Math.floor(Math.log10(highest));
  for (const step of [1, 2, 2.5, 5, 10]) if (highest <= step * magnitude) return step * magnitude;
  return 10 * magnitude;
}

/** The 30-day availability across services: the mean of each service's own figure. */
export function overallUptime(
  services: readonly { uptime: { month: number | null } }[],
): number | null {
  const known = services
    .map((service) => service.uptime.month)
    .filter((value): value is number => value !== null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null;
}

export const rangeLabel = { "24h": "24 小時", "7d": "7 天", "30d": "30 天" } as const;
export const rangeStart = { "24h": "24 小時前", "7d": "7 天前", "30d": "30 天前" } as const;

const units = ["B", "KiB", "MiB", "GiB", "TiB"];
/** Bytes in binary units, three significant figures at most. */
export function bytesText(bytes: number | null): string {
  if (bytes === null) return "—";
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = unit === 0 || value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[unit]}`;
}

export const rateText = (bytesPerSecond: number | null) =>
  bytesPerSecond === null ? "—" : `${bytesText(bytesPerSecond)}/s`;

/** CPU cores as Kubernetes millicores ("19m"), the unit requests and limits use. */
export function coresText(cores: number | null): string {
  if (cores === null) return "—";
  const milli = cores * 1000;
  if (milli > 0 && milli < 1) return "<1m";
  return `${Math.round(milli)}m`;
}

/** A slot's time window: slot `index` of `count`, the last one ending at `end`. */
export function slotWindow(end: number, stepSeconds: number, count: number, index: number) {
  const until = end - (count - 1 - index) * stepSeconds * 1000;
  return { start: until - stepSeconds * 1000, end: until };
}

const dayTime = new Intl.DateTimeFormat("zh-TW", {
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const clock = new Intl.DateTimeFormat("zh-TW", {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/** "11/27 14:00–14:15", or both dates when the window crosses midnight. */
export function windowText(start: number, end: number): string {
  return sameDay(start, end - 1)
    ? `${dayTime.format(start)}–${clock.format(end)}`
    : `${dayTime.format(start)} – ${dayTime.format(end)}`;
}

export const clockText = (value: string) => clock.format(Date.parse(value));

/** Lowest, highest, mean and newest of the known values. */
export function seriesStats(values: readonly (number | null)[]) {
  const known = values.filter((value): value is number => value !== null);
  if (!known.length) return null;
  return {
    min: Math.min(...known),
    max: Math.max(...known),
    mean: known.reduce((sum, value) => sum + value, 0) / known.length,
    latest: known.at(-1)!,
  };
}

type Dated = { start: string; end: string | null; seconds: number };

/** Count, total time and whether one is still going, for the 事件 summary line. */
export function incidentTotals(incidents: readonly Dated[]) {
  return {
    count: incidents.length,
    seconds: incidents.reduce((sum, incident) => sum + incident.seconds, 0),
    ongoing: incidents.filter((incident) => incident.end === null).length,
  };
}

const dayHeading = new Intl.DateTimeFormat("zh-TW", {
  month: "long",
  day: "numeric",
  weekday: "short",
});

/** Incidents (newest first) under one heading per local day of their start. */
export function byDay<T extends Dated>(incidents: readonly T[]): { day: string; items: T[] }[] {
  const groups: { day: string; items: T[] }[] = [];
  for (const incident of incidents) {
    const day = dayHeading.format(Date.parse(incident.start));
    const last = groups.at(-1);
    if (last?.day === day) last.items.push(incident);
    else groups.push({ day, items: [incident] });
  }
  return groups;
}

/** Workloads under their namespace, in the order the API gave. */
export function byNamespace<T extends { namespace: string }>(workloads: readonly T[]) {
  const groups = new Map<string, T[]>();
  for (const workload of workloads) {
    const list = groups.get(workload.namespace) ?? [];
    list.push(workload);
    groups.set(workload.namespace, list);
  }
  return [...groups.entries()].map(([namespace, items]) => ({ namespace, items }));
}

/** Disk mounts in words: the root filesystem is the system disk. */
export const mountLabel = (mount: string) => (mount === "/" ? "系統磁碟" : mount);
