import type { Incident, IncidentLog } from "./incidents.ts";
import type { Prometheus, Sample, Series } from "./prometheus.ts";
import { promString } from "./prometheus.ts";
import { byLabel, iso, minute, ms, ratio, slotValues } from "./series.ts";
import { PROBE_JOB, type ProbeTarget } from "./targets.ts";

/**
 * Service status from Prometheus: PromQL for the probe job, and pure functions that turn
 * the answers into the service list and one service's detail.
 */

/** 30 days in 90 slots for the history strip. */
export const HISTORY_SLOTS = 90;
export const HISTORY_STEP_SECONDS = (30 * 86_400) / HISTORY_SLOTS;
/** The list's response-time sparkline: 24 hours in 48 half-hour slots. */
export const TREND_SLOTS = 48;
export const TREND_STEP_SECONDS = 30 * 60;

/**
 * The detail page's periods. Each slot is one point of both charts; steps keep every
 * period under 100 points (24 h: 15 min, 7 d: 2 h, 30 d: 8 h, the history strip's slot).
 */
export const RANGES = {
  "24h": { seconds: 86_400, step: 15 * 60 },
  "7d": { seconds: 7 * 86_400, step: 2 * 3600 },
  "30d": { seconds: 30 * 86_400, step: HISTORY_STEP_SECONDS },
} as const;
export type Range = keyof typeof RANGES;
export const RANGE_KEYS = ["24h", "7d", "30d"] as const satisfies readonly Range[];
export const rangeSlots = (range: Range) => RANGES[range].seconds / RANGES[range].step;

const probe = `job=${promString(PROBE_JOB)}`;

export const queries = {
  up: `max by (id) (probe_success{${probe}})`,
  uptimeDay: `avg by (id) (avg_over_time(probe_success{${probe}}[24h]))`,
  uptimeWeek: `avg by (id) (avg_over_time(probe_success{${probe}}[7d]))`,
  uptimeMonth: `avg by (id) (avg_over_time(probe_success{${probe}}[30d]))`,
  latency: `max by (id) (probe_duration_seconds{${probe}})`,
  latencyP95: `max by (id) (quantile_over_time(0.95, probe_duration_seconds{${probe}}[24h]))`,
  certExpiry: `min by (id) (probe_ssl_earliest_cert_expiry{${probe}})`,
  history: `avg by (id) (avg_over_time(probe_success{${probe}}[${HISTORY_STEP_SECONDS}s]))`,
  trend: `avg by (id) (avg_over_time(probe_duration_seconds{${probe}}[${TREND_STEP_SECONDS}s]))`,
};

/** One service over a period: median and p95 response time and availability per slot. */
export const serviceQuery = (id: string, step: number) => {
  const selector = `${probe},id=${promString(id)}`;
  return {
    p50: `max by (id) (quantile_over_time(0.5, probe_duration_seconds{${selector}}[${step}s]))`,
    p95: `max by (id) (quantile_over_time(0.95, probe_duration_seconds{${selector}}[${step}s]))`,
    availability: `avg by (id) (avg_over_time(probe_success{${selector}}[${step}s]))`,
  };
};

export type State = "up" | "down" | "unknown";
export type Uptime = { day: number | null; week: number | null; month: number | null };
export type ServiceSummary = ProbeTarget & {
  state: State;
  uptime: Uptime;
  latencyMs: number | null;
  latencyP95Ms: number | null;
  certExpiresAt: string | null;
  /** Share of successful probes per slot, oldest first; null where nothing was probed. */
  history: (number | null)[];
  /** Average response time (ms) per half hour over 24 hours, oldest first. */
  latencyTrend: (number | null)[];
};
export type Overview = {
  checkedAt: string;
  historyEnd: string;
  historyStepSeconds: number;
  trendStepSeconds: number;
  services: ServiceSummary[];
};
export type ServiceDetail = ServiceSummary & {
  checkedAt: string;
  range: Range;
  /** Slot length; the last slot ends at checkedAt. */
  stepSeconds: number;
  latency: { p50: (number | null)[]; p95: (number | null)[] };
  availability: (number | null)[];
  /** This service's incidents in the last 30 days, newest first. */
  incidents: Incident[];
  incidentStepSeconds: number;
  /** When the current state began, if an incident in the last 30 days says so. */
  lastChangeAt: string | null;
};

export function stateOf(value: number | null | undefined): State {
  if (value === undefined || value === null) return "unknown";
  return value >= 1 ? "up" : "down";
}

/** Availability ratios placed into slots (clamped to 0–1). */
export const slots = (series: Series | undefined, end: number, step: number, count: number) =>
  slotValues(series, end, step, count, (value) => ratio(value));

type OverviewAnswers = Record<Exclude<keyof typeof queries, "history" | "trend">, Sample[]> & {
  history: Series[];
  trend: Series[];
};

export function buildOverview(
  targets: readonly ProbeTarget[],
  answers: OverviewAnswers,
  now: number,
): Overview {
  const up = byLabel(answers.up, "id");
  const day = byLabel(answers.uptimeDay, "id");
  const week = byLabel(answers.uptimeWeek, "id");
  const month = byLabel(answers.uptimeMonth, "id");
  const latency = byLabel(answers.latency, "id");
  const p95 = byLabel(answers.latencyP95, "id");
  const cert = byLabel(answers.certExpiry, "id");
  const history = new Map(answers.history.map((series) => [series.labels.id, series]));
  const trend = new Map(answers.trend.map((series) => [series.labels.id, series]));
  return {
    checkedAt: iso(now),
    historyEnd: iso(now),
    historyStepSeconds: HISTORY_STEP_SECONDS,
    trendStepSeconds: TREND_STEP_SECONDS,
    services: targets.map((target) => {
      const expiry = cert.get(target.id) ?? null;
      return {
        ...target,
        state: stateOf(up.get(target.id)),
        uptime: {
          day: ratio(day.get(target.id) ?? null),
          week: ratio(week.get(target.id) ?? null),
          month: ratio(month.get(target.id) ?? null),
        },
        latencyMs: ms(latency.get(target.id) ?? null),
        latencyP95Ms: ms(p95.get(target.id) ?? null),
        // Plain-HTTP targets and failed handshakes have no certificate sample.
        certExpiresAt: expiry && expiry > 0 ? iso(Math.round(expiry)) : null,
        history: slots(history.get(target.id), now, HISTORY_STEP_SECONDS, HISTORY_SLOTS),
        latencyTrend: slotValues(trend.get(target.id), now, TREND_STEP_SECONDS, TREND_SLOTS, ms),
      };
    }),
  };
}

/** Every overview query at once; any failure fails the whole read (no half-true page). */
export async function readOverview(
  prometheus: Prometheus,
  targets: readonly ProbeTarget[],
  now = Math.floor(Date.now() / 1000),
): Promise<Overview> {
  const time = minute(now);
  const instant = (promql: string) => prometheus.query(promql, time);
  const range = (promql: string, step: number, count: number) =>
    prometheus.queryRange(promql, time - (count - 1) * step, time, step);
  const [up, uptimeDay, uptimeWeek, uptimeMonth, latency, latencyP95, certExpiry, history, trend] =
    await Promise.all([
      instant(queries.up),
      instant(queries.uptimeDay),
      instant(queries.uptimeWeek),
      instant(queries.uptimeMonth),
      instant(queries.latency),
      instant(queries.latencyP95),
      instant(queries.certExpiry),
      range(queries.history, HISTORY_STEP_SECONDS, HISTORY_SLOTS),
      range(queries.trend, TREND_STEP_SECONDS, TREND_SLOTS),
    ]);
  return buildOverview(
    targets,
    { up, uptimeDay, uptimeWeek, uptimeMonth, latency, latencyP95, certExpiry, history, trend },
    time,
  );
}

/** When the current state began: the ongoing incident's start, or the last one's end. */
export function lastChange(state: State, incidents: readonly Incident[]): string | null {
  const latest = incidents[0];
  if (!latest || state === "unknown") return null;
  if (state === "down") return latest.end === null ? latest.start : null;
  return latest.end;
}

export function buildDetail(
  summary: ServiceSummary,
  range: Range,
  answers: { p50: Series[]; p95: Series[]; availability: Series[] },
  log: Pick<IncidentLog, "incidents" | "stepSeconds">,
  end: number,
): ServiceDetail {
  const { step } = RANGES[range];
  const count = rangeSlots(range);
  const incidents = log.incidents
    .filter((incident) => incident.serviceId === summary.id)
    .slice(0, 100)
    .map(({ start, end: until, seconds }) => ({ start, end: until, seconds }));
  return {
    ...summary,
    checkedAt: iso(end),
    range,
    stepSeconds: step,
    latency: {
      p50: slotValues(answers.p50[0], end, step, count, ms),
      p95: slotValues(answers.p95[0], end, step, count, ms),
    },
    availability: slots(answers.availability[0], end, step, count),
    incidents,
    incidentStepSeconds: log.stepSeconds,
    lastChangeAt: lastChange(summary.state, incidents),
  };
}

export async function readDetail(
  prometheus: Prometheus,
  summary: ServiceSummary,
  range: Range,
  incidents: () => Promise<IncidentLog>,
  now = Math.floor(Date.now() / 1000),
): Promise<ServiceDetail> {
  const end = minute(now);
  const { step } = RANGES[range];
  const start = end - (rangeSlots(range) - 1) * step;
  const service = serviceQuery(summary.id, step);
  const [p50, p95, availability, log] = await Promise.all([
    prometheus.queryRange(service.p50, start, end, step),
    prometheus.queryRange(service.p95, start, end, step),
    prometheus.queryRange(service.availability, start, end, step),
    incidents(),
  ]);
  return buildDetail(summary, range, { p50, p95, availability }, log, end);
}
