import { request } from "@/api/client";
import { choice, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { UserFacingError } from "@/lib/errors";

export type Monitoring = components["schemas"]["ServiceMonitoring"];
export type ServiceSummary = components["schemas"]["ServiceSummary"];
export type ServiceDetail = components["schemas"]["ServiceDetail"];
export type ClusterDetail = components["schemas"]["ClusterDetail"];
export type IncidentLog = components["schemas"]["IncidentLog"];
export type Range = ServiceDetail["range"];
export const ranges = ["24h", "7d", "30d"] as const satisfies readonly Range[];

const invalid = () => new UserFacingError("API 回應格式不符。請確認前後端契約。");
function num(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid();
  return value;
}
const maybe = <T>(value: unknown, parse: (value: unknown) => T): T | null =>
  value === null ? null : parse(value);
const maybeNum = (value: unknown) => maybe(value, num);
const numbers = (value: unknown) => items(value, maybeNum);
function bool(value: unknown): boolean {
  if (typeof value !== "boolean") throw invalid();
  return value;
}

function parseSummary(value: unknown): ServiceSummary {
  const service = record(value);
  const uptime = record(service.uptime);
  return {
    id: text(service.id),
    name: text(service.name),
    kind: choice(service.kind, ["core", "route"]),
    category: maybe(service.category, text),
    url: maybe(service.url, text),
    ingress: maybe(service.ingress, (value) => choice(value, ["wan", "internal"] as const)),
    section: choice(service.section, ["category", "member", "uncategorized"]),
    owner: maybe(service.owner, text),
    state: choice(service.state, ["up", "down", "unknown"]),
    uptime: {
      day: maybeNum(uptime.day),
      week: maybeNum(uptime.week),
      month: maybeNum(uptime.month),
    },
    latencyMs: maybeNum(service.latencyMs),
    latencyP95Ms: maybeNum(service.latencyP95Ms),
    totalMs: maybeNum(service.totalMs),
    certExpiresAt: maybe(service.certExpiresAt, text),
    history: numbers(service.history),
    latencyTrend: numbers(service.latencyTrend),
  };
}

function parseIncident(value: unknown) {
  const incident = record(value);
  return {
    start: text(incident.start),
    end: maybe(incident.end, text),
    seconds: num(incident.seconds),
  };
}

export async function loadMonitoring(signal: AbortSignal): Promise<Monitoring> {
  const value = record(await request("/status/monitoring", { signal }));
  if (value.configured === false) return { configured: false };
  if (value.configured !== true) throw invalid();
  return {
    configured: true,
    checkedAt: text(value.checkedAt),
    historyEnd: text(value.historyEnd),
    historyStepSeconds: num(value.historyStepSeconds),
    trendStepSeconds: num(value.trendStepSeconds),
    services: items(value.services, parseSummary),
  };
}

export async function loadServiceDetail(
  id: string,
  range: Range,
  signal: AbortSignal,
): Promise<ServiceDetail> {
  const value = record(
    await request(`/status/monitoring/${encodeURIComponent(id)}?range=${range}`, {
      signal,
    }),
  );
  const latency = record(value.latency);
  const total = record(value.total);
  const phases = record(value.phasesMs);
  return {
    ...parseSummary(value),
    checkedAt: text(value.checkedAt),
    range: choice(value.range, ranges),
    stepSeconds: num(value.stepSeconds),
    latency: { p50: numbers(latency.p50), p95: numbers(latency.p95) },
    total: { p50: numbers(total.p50), p95: numbers(total.p95) },
    phasesMs: {
      resolve: maybeNum(phases.resolve),
      connect: maybeNum(phases.connect),
      tls: maybeNum(phases.tls),
      processing: maybeNum(phases.processing),
      transfer: maybeNum(phases.transfer),
    },
    availability: numbers(value.availability),
    incidents: items(value.incidents, parseIncident),
    incidentStepSeconds: num(value.incidentStepSeconds),
    lastChangeAt: maybe(value.lastChangeAt, text),
  };
}

export async function loadIncidents(signal: AbortSignal): Promise<IncidentLog> {
  const value = record(await request("/status/incidents", { signal }));
  return {
    checkedAt: text(value.checkedAt),
    since: text(value.since),
    stepSeconds: num(value.stepSeconds),
    incidents: items(value.incidents, (item) => {
      const incident = record(item);
      return {
        ...parseIncident(incident),
        serviceId: text(incident.serviceId),
        serviceName: text(incident.serviceName),
      };
    }),
    truncated: bool(value.truncated),
  };
}

function parseTrend(value: unknown) {
  const trend = record(value);
  return { now: maybeNum(trend.now), series: numbers(trend.series) };
}

export async function loadCluster(signal: AbortSignal): Promise<ClusterDetail> {
  const value = record(await request("/admin/status/cluster", { signal }));
  const pods = record(value.pods);
  const restarts = record(pods.restarts);
  return {
    checkedAt: text(value.checkedAt),
    nodeStepSeconds: num(value.nodeStepSeconds),
    workloadStepSeconds: num(value.workloadStepSeconds),
    nodes: items(value.nodes, (item) => {
      const node = record(item);
      const memory = record(node.memory);
      const network = record(node.network);
      return {
        name: text(node.name),
        cpu: parseTrend(node.cpu),
        memory: { ...parseTrend(memory), totalBytes: maybeNum(memory.totalBytes) },
        disks: items(node.disks, (disk) => {
          const entry = record(disk);
          return {
            ...parseTrend(entry),
            mount: text(entry.mount),
            sizeBytes: maybeNum(entry.sizeBytes),
          };
        }),
        network: { receive: parseTrend(network.receive), transmit: parseTrend(network.transmit) },
      };
    }),
    workloads: items(value.workloads, (item) => {
      const workload = record(item);
      return {
        namespace: text(workload.namespace),
        name: text(workload.name),
        kind: choice(workload.kind, ["deployment", "statefulset"]),
        cpu: parseTrend(workload.cpu),
        memory: parseTrend(workload.memory),
      };
    }),
    volumes: items(value.volumes, (item) => {
      const group = record(item);
      return {
        claims: items(group.claims, (claim) => {
          const entry = record(claim);
          return { namespace: text(entry.namespace), name: text(entry.name) };
        }),
        capacityBytes: num(group.capacityBytes),
        availableBytes: num(group.availableBytes),
      };
    }),
    pods: {
      namespace: text(pods.namespace),
      notReady: items(pods.notReady, text),
      restarts: {
        total: num(restarts.total),
        pods: items(restarts.pods, (item) => {
          const pod = record(item);
          return { name: text(pod.name), count: num(pod.count) };
        }),
      },
    },
  };
}
