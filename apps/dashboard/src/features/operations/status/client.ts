import { request } from "@/api/client";
import { choice, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { UserFacingError } from "@/lib/errors";

export type Monitoring = components["schemas"]["ServiceMonitoring"];
export type ServiceSummary = components["schemas"]["ServiceSummary"];
export type ServiceDetail = components["schemas"]["ServiceDetail"];
export type ClusterStatus = components["schemas"]["ClusterStatus"];

const invalid = () => new UserFacingError("API 回應格式不符。請確認前後端契約。");
function num(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) throw invalid();
  return value;
}
const maybe = <T>(value: unknown, parse: (value: unknown) => T): T | null =>
  value === null ? null : parse(value);

function parseSummary(value: unknown): ServiceSummary {
  const service = record(value);
  const uptime = record(service.uptime);
  return {
    id: text(service.id),
    name: text(service.name),
    kind: choice(service.kind, ["core", "route"]),
    category: maybe(service.category, text),
    url: text(service.url),
    ingress: maybe(service.ingress, (value) => choice(value, ["wan", "internal"] as const)),
    state: choice(service.state, ["up", "down", "unknown"]),
    uptime: {
      day: maybe(uptime.day, num),
      week: maybe(uptime.week, num),
      month: maybe(uptime.month, num),
    },
    latencyMs: maybe(service.latencyMs, num),
    latencyP95Ms: maybe(service.latencyP95Ms, num),
    certExpiresAt: maybe(service.certExpiresAt, text),
    history: items(service.history, (slot) => maybe(slot, num)),
  };
}

function parseCluster(value: unknown): ClusterStatus {
  const cluster = record(value);
  const restarts = record(cluster.restarts);
  return {
    namespace: text(cluster.namespace),
    nodes: items(cluster.nodes, (item) => {
      const node = record(item);
      return {
        name: text(node.name),
        cpu: maybe(node.cpu, num),
        memory: maybe(node.memory, num),
        disks: items(node.disks, (disk) => {
          const entry = record(disk);
          return { mount: text(entry.mount), used: num(entry.used) };
        }),
      };
    }),
    restarts: {
      total: num(restarts.total),
      pods: items(restarts.pods, (item) => {
        const pod = record(item);
        return { name: text(pod.name), count: num(pod.count) };
      }),
    },
    notReady: items(cluster.notReady, text),
  };
}

export async function loadMonitoring(signal: AbortSignal): Promise<Monitoring> {
  const value = record(await request("/admin/status/monitoring", { signal }));
  if (value.configured === false) return { configured: false };
  if (value.configured !== true) throw invalid();
  return {
    configured: true,
    checkedAt: text(value.checkedAt),
    historyEnd: text(value.historyEnd),
    historyStepSeconds: num(value.historyStepSeconds),
    services: items(value.services, parseSummary),
    cluster: parseCluster(value.cluster),
  };
}

export async function loadServiceDetail(id: string, signal: AbortSignal): Promise<ServiceDetail> {
  const value = record(
    await request(`/admin/status/monitoring/${encodeURIComponent(id)}`, { signal }),
  );
  return {
    ...parseSummary(value),
    checkedAt: text(value.checkedAt),
    historyEnd: text(value.historyEnd),
    historyStepSeconds: num(value.historyStepSeconds),
    latencyStepSeconds: num(value.latencyStepSeconds),
    latencySeries: items(value.latencySeries, (item) => {
      const point = record(item);
      return { time: text(point.time), ms: maybe(point.ms, num) };
    }),
    incidents: items(value.incidents, (item) => {
      const incident = record(item);
      return {
        start: text(incident.start),
        end: maybe(incident.end, text),
        seconds: num(incident.seconds),
      };
    }),
    lastChangeAt: maybe(value.lastChangeAt, text),
  };
}
