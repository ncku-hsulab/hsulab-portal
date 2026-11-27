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

/** Plain text for a history slot, for the tooltip and screen readers. */
export function slotLabel(value: number | null, end: Date, stepSeconds: number): string {
  const start = new Date(end.getTime() - stepSeconds * 1000);
  const format = new Intl.DateTimeFormat("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    hour12: false,
  });
  return `${format.format(start)}–${format.format(end)}：${value === null ? "沒有資料" : percent(value)}`;
}

/** The latency chart's scale: a round ceiling above the highest point. */
export function chartCeiling(values: readonly (number | null)[]): number {
  const highest = Math.max(0, ...values.filter((value): value is number => value !== null));
  if (highest === 0) return 100;
  const magnitude = 10 ** Math.floor(Math.log10(highest));
  for (const step of [1, 2, 2.5, 5, 10]) if (highest <= step * magnitude) return step * magnitude;
  return 10 * magnitude;
}
