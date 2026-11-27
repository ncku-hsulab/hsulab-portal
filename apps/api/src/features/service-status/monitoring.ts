import type { Prometheus, Sample, Series } from "./prometheus.ts";
import { promString } from "./prometheus.ts";
import type { ProbeTarget } from "./targets.ts";

/**
 * Service status from Prometheus: PromQL for the probe job and the cluster, and pure
 * functions that turn the answers into what the status page shows.
 */

export const PROBE_JOB = "hsulab-probes";
export const WORKLOAD_NAMESPACE = "hsulab-production";
/** 30 days in 90 slots for the history strip. */
export const HISTORY_SLOTS = 90;
export const HISTORY_STEP_SECONDS = (30 * 86_400) / HISTORY_SLOTS;
export const LATENCY_STEP_SECONDS = 15 * 60;
export const INCIDENT_STEP_SECONDS = 5 * 60;

const probe = `job=${promString(PROBE_JOB)}`;
const ns = `namespace=${promString(WORKLOAD_NAMESPACE)}`;
const disks = `fstype=~"ext4|xfs|btrfs|zfs",mountpoint!~"/boot.*"`;
const node = `* on (instance) group_left (nodename) node_uname_info`;

export const queries = {
  up: `max by (id) (probe_success{${probe}})`,
  uptimeDay: `avg by (id) (avg_over_time(probe_success{${probe}}[24h]))`,
  uptimeWeek: `avg by (id) (avg_over_time(probe_success{${probe}}[7d]))`,
  uptimeMonth: `avg by (id) (avg_over_time(probe_success{${probe}}[30d]))`,
  latency: `max by (id) (probe_duration_seconds{${probe}})`,
  latencyP95: `max by (id) (quantile_over_time(0.95, probe_duration_seconds{${probe}}[24h]))`,
  certExpiry: `min by (id) (probe_ssl_earliest_cert_expiry{${probe}})`,
  history: `avg by (id) (avg_over_time(probe_success{${probe}}[${HISTORY_STEP_SECONDS}s]))`,
  cpu: `(1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m]))) ${node}`,
  memory: `(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) ${node}`,
  disk: `(1 - node_filesystem_avail_bytes{${disks}} / node_filesystem_size_bytes{${disks}}) ${node}`,
  restarts: `sum by (pod) (increase(kube_pod_container_status_restarts_total{${ns}}[24h]))`,
  // Running or pending pods that are not ready; finished Job pods are never "ready".
  notReady: `max by (pod) (kube_pod_status_ready{${ns},condition="true"} == 0) and on (pod) max by (pod) (kube_pod_status_phase{${ns},phase=~"Pending|Running"} == 1)`,
};

export const serviceQuery = (id: string) => ({
  latency: `avg by (id) (avg_over_time(probe_duration_seconds{${probe},id=${promString(id)}}[${LATENCY_STEP_SECONDS}s]))`,
  success: `min by (id) (min_over_time(probe_success{${probe},id=${promString(id)}}[${INCIDENT_STEP_SECONDS}s]))`,
});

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
};
export type ClusterNode = {
  name: string;
  cpu: number | null;
  memory: number | null;
  disks: { mount: string; used: number }[];
};
export type ClusterStatus = {
  namespace: string;
  nodes: ClusterNode[];
  restarts: { total: number; pods: { name: string; count: number }[] };
  notReady: string[];
};
export type Overview = {
  checkedAt: string;
  historyEnd: string;
  historyStepSeconds: number;
  services: ServiceSummary[];
  cluster: ClusterStatus;
};
export type Incident = { start: string; end: string | null; seconds: number };
export type ServiceDetail = ServiceSummary & {
  checkedAt: string;
  /** The history strip's window, as in the overview the summary came from. */
  historyEnd: string;
  historyStepSeconds: number;
  latencyStepSeconds: number;
  latencySeries: { time: string; ms: number | null }[];
  incidents: Incident[];
  /** When the state last flipped within the 7 days looked at; null if it did not. */
  lastChangeAt: string | null;
};

const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const ratio = (value: number | null) =>
  value === null ? null : Math.round(Math.min(1, Math.max(0, value)) * 10_000) / 10_000;
const ms = (seconds: number | null) => (seconds === null ? null : Math.round(seconds * 1000));

export function byLabel(samples: readonly Sample[], label: string): Map<string, number | null> {
  const values = new Map<string, number | null>();
  for (const sample of samples) {
    const key = sample.labels[label];
    if (key !== undefined) values.set(key, sample.value);
  }
  return values;
}

export function stateOf(value: number | null | undefined): State {
  if (value === undefined || value === null) return "unknown";
  return value >= 1 ? "up" : "down";
}

/** Range points placed into `count` slots ending at `end`; missing slots stay null. */
export function slots(
  series: Series | undefined,
  end: number,
  step: number,
  count: number,
): (number | null)[] {
  const result: (number | null)[] = Array.from({ length: count }, () => null);
  const start = end - (count - 1) * step;
  for (const point of series?.points ?? []) {
    const index = Math.round((point.time - start) / step);
    if (index >= 0 && index < count) result[index] = ratio(point.value);
  }
  return result;
}

/**
 * Failed stretches from a min-over-window success series: consecutive failing points form
 * one incident; a gap without data ends it. Times are as precise as the step.
 */
export function incidents(series: Series | undefined, step: number): Incident[] {
  const found: Incident[] = [];
  let start: number | null = null;
  let last = 0;
  let previous: number | null = null;
  const record = (from: number, end: number | null, until: number) =>
    found.push({
      start: iso(from),
      end: end === null ? null : iso(end),
      seconds: Math.max(step, until - from),
    });
  for (const point of series?.points ?? []) {
    if (start !== null && previous !== null && point.time - previous > step * 1.5) {
      record(start, last, last);
      start = null;
    }
    previous = point.time;
    if (point.value === null) continue;
    if (point.value < 1) {
      start ??= point.time;
      last = point.time;
    } else if (start !== null) {
      record(start, point.time, point.time);
      start = null;
    }
  }
  // Still failing at the last point: ongoing.
  if (start !== null) record(start, null, last + step);
  return found.reverse();
}

export function lastChange(series: Series | undefined): string | null {
  const points = (series?.points ?? []).filter((point) => point.value !== null);
  for (let index = points.length - 1; index > 0; index--)
    if (stateOf(points[index]!.value) !== stateOf(points[index - 1]!.value))
      return iso(points[index]!.time);
  return null;
}

export function clusterStatus(answers: {
  cpu: Sample[];
  memory: Sample[];
  disk: Sample[];
  restarts: Sample[];
  notReady: Sample[];
}): ClusterStatus {
  const nodes = new Map<string, ClusterNode>();
  const nodeOf = (sample: Sample) => {
    const name = sample.labels.nodename ?? sample.labels.instance ?? "node";
    let entry = nodes.get(name);
    if (!entry) nodes.set(name, (entry = { name, cpu: null, memory: null, disks: [] }));
    return entry;
  };
  for (const sample of answers.cpu) nodeOf(sample).cpu = ratio(sample.value);
  for (const sample of answers.memory) nodeOf(sample).memory = ratio(sample.value);
  for (const sample of answers.disk) {
    const used = ratio(sample.value);
    const mount = sample.labels.mountpoint;
    if (used !== null && mount) nodeOf(sample).disks.push({ mount, used });
  }
  for (const entry of nodes.values()) entry.disks.sort((a, b) => a.mount.localeCompare(b.mount));
  const pods = answers.restarts
    .map((sample) => ({ name: sample.labels.pod ?? "", count: Math.round(sample.value ?? 0) }))
    .filter((pod) => pod.name && pod.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return {
    namespace: WORKLOAD_NAMESPACE,
    nodes: [...nodes.values()].sort((a, b) => a.name.localeCompare(b.name)),
    restarts: { total: pods.reduce((sum, pod) => sum + pod.count, 0), pods: pods.slice(0, 10) },
    notReady: answers.notReady
      .map((sample) => sample.labels.pod ?? "")
      .filter(Boolean)
      .sort(),
  };
}

type OverviewAnswers = Record<Exclude<keyof typeof queries, "history">, Sample[]> & {
  history: Series[];
};

export function buildOverview(
  targets: readonly ProbeTarget[],
  answers: OverviewAnswers,
  now: number,
  historyEnd: number,
): Overview {
  const up = byLabel(answers.up, "id");
  const day = byLabel(answers.uptimeDay, "id");
  const week = byLabel(answers.uptimeWeek, "id");
  const month = byLabel(answers.uptimeMonth, "id");
  const latency = byLabel(answers.latency, "id");
  const p95 = byLabel(answers.latencyP95, "id");
  const cert = byLabel(answers.certExpiry, "id");
  const history = new Map(answers.history.map((series) => [series.labels.id, series]));
  return {
    checkedAt: iso(now),
    historyEnd: iso(historyEnd),
    historyStepSeconds: HISTORY_STEP_SECONDS,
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
        history: slots(history.get(target.id), historyEnd, HISTORY_STEP_SECONDS, HISTORY_SLOTS),
      };
    }),
    cluster: clusterStatus(answers),
  };
}

/** Every overview query at once; any failure fails the whole read (no half-true page). */
export async function readOverview(
  prometheus: Prometheus,
  targets: readonly ProbeTarget[],
  now = Math.floor(Date.now() / 1000),
): Promise<Overview> {
  const time = now - (now % 60);
  const instant = (promql: string) => prometheus.query(promql, time);
  const [up, uptimeDay, uptimeWeek, uptimeMonth, latency, latencyP95, certExpiry, cpu, memory] =
    await Promise.all([
      instant(queries.up),
      instant(queries.uptimeDay),
      instant(queries.uptimeWeek),
      instant(queries.uptimeMonth),
      instant(queries.latency),
      instant(queries.latencyP95),
      instant(queries.certExpiry),
      instant(queries.cpu),
      instant(queries.memory),
    ]);
  const [disk, restarts, notReady, history] = await Promise.all([
    instant(queries.disk),
    instant(queries.restarts),
    instant(queries.notReady),
    prometheus.queryRange(
      queries.history,
      time - (HISTORY_SLOTS - 1) * HISTORY_STEP_SECONDS,
      time,
      HISTORY_STEP_SECONDS,
    ),
  ]);
  return buildOverview(
    targets,
    {
      up,
      uptimeDay,
      uptimeWeek,
      uptimeMonth,
      latency,
      latencyP95,
      certExpiry,
      cpu,
      memory,
      disk,
      restarts,
      notReady,
      history,
    },
    time,
    time,
  );
}

export async function readDetail(
  prometheus: Prometheus,
  summary: ServiceSummary,
  historyEnd: string,
  now = Math.floor(Date.now() / 1000),
): Promise<ServiceDetail> {
  const time = now - (now % 60);
  const service = serviceQuery(summary.id);
  const latencyStart = time - 86_400;
  const [latency, success] = await Promise.all([
    prometheus.queryRange(service.latency, latencyStart, time, LATENCY_STEP_SECONDS),
    prometheus.queryRange(service.success, time - 7 * 86_400, time, INCIDENT_STEP_SECONDS),
  ]);
  const count = 86_400 / LATENCY_STEP_SECONDS + 1;
  const latencyValues = new Map(
    (latency[0]?.points ?? []).map((point) => [point.time, ms(point.value)]),
  );
  return {
    ...summary,
    checkedAt: iso(time),
    historyEnd,
    historyStepSeconds: HISTORY_STEP_SECONDS,
    latencyStepSeconds: LATENCY_STEP_SECONDS,
    latencySeries: Array.from({ length: count }, (_, index) => {
      const at = latencyStart + index * LATENCY_STEP_SECONDS;
      return { time: iso(at), ms: latencyValues.get(at) ?? null };
    }),
    incidents: incidents(success[0], INCIDENT_STEP_SECONDS).slice(0, 50),
    lastChangeAt: lastChange(success[0]),
  };
}
