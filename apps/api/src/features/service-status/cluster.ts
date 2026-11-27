import type { Prometheus, Sample, Series } from "./prometheus.ts";
import { iso, lastKnown, limited, minute, ratio, slotValues } from "./series.ts";

/**
 * 叢集: node CPU, memory, disk and network over 24 hours, the Deployments and StatefulSets
 * of the lab's namespaces with their CPU and memory, persistent volume space, and pod health.
 *
 * Bounded on purpose: two namespaces, coarse steps (15 minutes for nodes, 30 for workloads),
 * capped node/disk/workload/volume counts, and at most a few queries in flight. Workloads
 * come from kube-prometheus-stack's `namespace_workload_pod:kube_pod_owner:relabel` rule.
 */

export const WORKLOAD_NAMESPACES = ["hsulab-production", "monitoring"] as const;
/** Pod readiness and restarts are about the lab's own workloads only. */
export const POD_NAMESPACE = "hsulab-production";
export const NODE_STEP_SECONDS = 15 * 60;
export const NODE_SLOTS = 86_400 / NODE_STEP_SECONDS;
export const WORKLOAD_STEP_SECONDS = 30 * 60;
export const WORKLOAD_SLOTS = 86_400 / WORKLOAD_STEP_SECONDS;
const MAX_NODES = 8;
const MAX_DISKS = 6;
const MAX_WORKLOADS = 40;
const MAX_VOLUMES = 40;

const namespaces = `namespace=~"${WORKLOAD_NAMESPACES.join("|")}"`;
const podNamespace = `namespace="${POD_NAMESPACE}"`;
const disks = `fstype=~"ext4|xfs|btrfs|zfs",mountpoint!~"/boot.*"`;
// Physical interfaces only; veth/cni/flannel/lo would count pod traffic twice.
const nics = `device=~"(en|eth|wl).+"`;
const node = `* on (instance) group_left (nodename) node_uname_info`;
const containers = `job="kubelet",metrics_path="/metrics/cadvisor",${namespaces},container!="",container!="POD"`;
const owner = `* on (namespace, pod) group_left (workload, workload_type) max by (namespace, pod, workload, workload_type) (namespace_workload_pod:kube_pod_owner:relabel{${namespaces},workload_type=~"deployment|statefulset"})`;
const byWorkload = "sum by (namespace, workload, workload_type)";

export const clusterQueries = {
  range: {
    cpu: `(1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[${NODE_STEP_SECONDS}s]))) ${node}`,
    memory: `(1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes) ${node}`,
    disk: `(1 - node_filesystem_avail_bytes{${disks}} / node_filesystem_size_bytes{${disks}}) ${node}`,
    receive: `sum by (instance) (rate(node_network_receive_bytes_total{${nics}}[${NODE_STEP_SECONDS}s])) ${node}`,
    transmit: `sum by (instance) (rate(node_network_transmit_bytes_total{${nics}}[${NODE_STEP_SECONDS}s])) ${node}`,
    workloadCpu: `${byWorkload} (rate(container_cpu_usage_seconds_total{${containers}}[${WORKLOAD_STEP_SECONDS}s]) ${owner})`,
    workloadMemory: `${byWorkload} (container_memory_working_set_bytes{${containers}} ${owner})`,
  },
  instant: {
    memoryTotal: `node_memory_MemTotal_bytes ${node}`,
    diskSize: `node_filesystem_size_bytes{${disks}} ${node}`,
    volumeCapacity: `max by (namespace, persistentvolumeclaim) (kubelet_volume_stats_capacity_bytes{job="kubelet",${namespaces}})`,
    volumeAvailable: `max by (namespace, persistentvolumeclaim) (kubelet_volume_stats_available_bytes{job="kubelet",${namespaces}})`,
    restarts: `sum by (pod) (increase(kube_pod_container_status_restarts_total{${podNamespace}}[24h]))`,
    // Running or pending pods that are not ready; finished Job pods are never "ready".
    notReady: `max by (pod) (kube_pod_status_ready{${podNamespace},condition="true"} == 0) and on (pod) max by (pod) (kube_pod_status_phase{${podNamespace},phase=~"Pending|Running"} == 1)`,
  },
};

/** The newest value and the 24-hour curve, oldest first. */
export type Trend = { now: number | null; series: (number | null)[] };
export type ClusterNode = {
  name: string;
  cpu: Trend;
  memory: Trend & { totalBytes: number | null };
  disks: (Trend & { mount: string; sizeBytes: number | null })[];
  /** Bytes per second on the physical interfaces. */
  network: { receive: Trend; transmit: Trend };
};
export type Workload = {
  namespace: string;
  name: string;
  kind: "deployment" | "statefulset";
  /** CPU cores. */
  cpu: Trend;
  /** Working-set bytes. */
  memory: Trend;
};
/** Claims whose numbers are identical share one filesystem and are shown together. */
export type VolumeGroup = {
  claims: { namespace: string; name: string }[];
  capacityBytes: number;
  availableBytes: number;
};
export type ClusterDetail = {
  checkedAt: string;
  nodeStepSeconds: number;
  workloadStepSeconds: number;
  nodes: ClusterNode[];
  workloads: Workload[];
  volumes: VolumeGroup[];
  pods: {
    namespace: string;
    notReady: string[];
    restarts: { total: number; pods: { name: string; count: number }[] };
  };
};

type RangeAnswers = Record<keyof typeof clusterQueries.range, Series[]>;
type InstantAnswers = Record<keyof typeof clusterQueries.instant, Sample[]>;

const nodeName = (labels: Record<string, string>) => labels.nodename ?? labels.instance ?? "node";
const whole = (value: number) => Math.round(value);
const cores = (value: number) => Math.round(value * 10_000) / 10_000;

function trend(
  series: Series | undefined,
  end: number,
  step: number,
  count: number,
  map: (value: number) => number | null = whole,
) {
  const values = slotValues(series, end, step, count, map);
  return { now: lastKnown(values), series: values };
}

export function clusterNodes(
  range: Pick<RangeAnswers, "cpu" | "memory" | "disk" | "receive" | "transmit">,
  instant: Pick<InstantAnswers, "memoryTotal" | "diskSize">,
  end: number,
): ClusterNode[] {
  const nodeTrend = (series: Series | undefined, map: (value: number) => number | null) =>
    trend(series, end, NODE_STEP_SECONDS, NODE_SLOTS, map);
  const find = (list: readonly Series[], name: string) =>
    list.find((series) => nodeName(series.labels) === name);
  const names = [...new Set(range.cpu.concat(range.memory).map((s) => nodeName(s.labels)))]
    .sort()
    .slice(0, MAX_NODES);
  return names.map((name) => {
    const total = instant.memoryTotal.find((sample) => nodeName(sample.labels) === name);
    const sizes = new Map(
      instant.diskSize
        .filter((sample) => nodeName(sample.labels) === name)
        .map((sample) => [sample.labels.mountpoint, sample.value]),
    );
    const mounts = new Map<string, Series>();
    for (const series of range.disk) {
      const mount = series.labels.mountpoint;
      if (mount && nodeName(series.labels) === name && !mounts.has(mount))
        mounts.set(mount, series);
    }
    return {
      name,
      cpu: nodeTrend(find(range.cpu, name), ratio),
      memory: { ...nodeTrend(find(range.memory, name), ratio), totalBytes: total?.value ?? null },
      disks: [...mounts.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .slice(0, MAX_DISKS)
        .map(([mount, series]) => ({
          mount,
          sizeBytes: sizes.get(mount) ?? null,
          ...nodeTrend(series, ratio),
        })),
      network: {
        receive: nodeTrend(find(range.receive, name), whole),
        transmit: nodeTrend(find(range.transmit, name), whole),
      },
    };
  });
}

export function clusterWorkloads(
  range: Pick<RangeAnswers, "workloadCpu" | "workloadMemory">,
  end: number,
): Workload[] {
  const key = (labels: Record<string, string>) => `${labels.namespace}/${labels.workload}`;
  const memory = new Map(range.workloadMemory.map((series) => [key(series.labels), series]));
  const cpu = new Map(range.workloadCpu.map((series) => [key(series.labels), series]));
  const found = new Map<string, Record<string, string>>();
  for (const series of range.workloadMemory.concat(range.workloadCpu))
    if (series.labels.namespace && series.labels.workload)
      found.set(key(series.labels), series.labels);
  const workloads: Workload[] = [];
  for (const [id, labels] of found) {
    const kind = labels.workload_type;
    if (kind !== "deployment" && kind !== "statefulset") continue;
    workloads.push({
      namespace: labels.namespace!,
      name: labels.workload!,
      kind,
      cpu: trend(cpu.get(id), end, WORKLOAD_STEP_SECONDS, WORKLOAD_SLOTS, cores),
      memory: trend(memory.get(id), end, WORKLOAD_STEP_SECONDS, WORKLOAD_SLOTS),
    });
  }
  // The lab's namespace first, then the heaviest by memory.
  const order = (namespace: string) => WORKLOAD_NAMESPACES.indexOf(namespace as never);
  return workloads
    .sort(
      (a, b) =>
        order(a.namespace) - order(b.namespace) ||
        (b.memory.now ?? 0) - (a.memory.now ?? 0) ||
        a.name.localeCompare(b.name),
    )
    .slice(0, MAX_WORKLOADS);
}

export function volumeGroups(
  capacity: readonly Sample[],
  available: readonly Sample[],
): VolumeGroup[] {
  const free = new Map(
    available.map((sample) => [
      `${sample.labels.namespace}/${sample.labels.persistentvolumeclaim}`,
      sample.value,
    ]),
  );
  const groups = new Map<string, VolumeGroup>();
  for (const sample of capacity) {
    const { namespace, persistentvolumeclaim: name } = sample.labels;
    const availableBytes = free.get(`${namespace}/${name}`);
    if (!namespace || !name || sample.value === null || availableBytes == null) continue;
    const id = `${sample.value}:${availableBytes}`;
    let group = groups.get(id);
    if (!group)
      groups.set(
        id,
        (group = { claims: [], capacityBytes: sample.value, availableBytes: availableBytes }),
      );
    group.claims.push({ namespace, name });
  }
  for (const group of groups.values())
    group.claims.sort(
      (a, b) => a.namespace.localeCompare(b.namespace) || a.name.localeCompare(b.name),
    );
  // Fullest first: that is the one to watch.
  return [...groups.values()]
    .sort((a, b) => a.availableBytes / a.capacityBytes - b.availableBytes / b.capacityBytes)
    .slice(0, MAX_VOLUMES);
}

export function podHealth(restarts: readonly Sample[], notReady: readonly Sample[]) {
  const pods = restarts
    .map((sample) => ({ name: sample.labels.pod ?? "", count: Math.round(sample.value ?? 0) }))
    .filter((pod) => pod.name && pod.count > 0)
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return {
    namespace: POD_NAMESPACE,
    restarts: { total: pods.reduce((sum, pod) => sum + pod.count, 0), pods: pods.slice(0, 10) },
    notReady: notReady
      .map((sample) => sample.labels.pod ?? "")
      .filter(Boolean)
      .sort(),
  };
}

export function buildCluster(range: RangeAnswers, instant: InstantAnswers, end: number) {
  return {
    checkedAt: iso(end),
    nodeStepSeconds: NODE_STEP_SECONDS,
    workloadStepSeconds: WORKLOAD_STEP_SECONDS,
    nodes: clusterNodes(range, instant, end),
    workloads: clusterWorkloads(range, end),
    volumes: volumeGroups(instant.volumeCapacity, instant.volumeAvailable),
    pods: podHealth(instant.restarts, instant.notReady),
  } satisfies ClusterDetail;
}

/** Every cluster query, a few at a time; any failure fails the read. */
export async function readCluster(
  prometheus: Prometheus,
  now = Math.floor(Date.now() / 1000),
): Promise<ClusterDetail> {
  const end = minute(now);
  const { range: r, instant: q } = clusterQueries;
  const nodes = (promql: string) => () =>
    prometheus.queryRange(
      promql,
      end - (NODE_SLOTS - 1) * NODE_STEP_SECONDS,
      end,
      NODE_STEP_SECONDS,
    );
  const workloads = (promql: string) => () =>
    prometheus.queryRange(
      promql,
      end - (WORKLOAD_SLOTS - 1) * WORKLOAD_STEP_SECONDS,
      end,
      WORKLOAD_STEP_SECONDS,
    );
  const at = (promql: string) => () => prometheus.query(promql, end);
  const [cpu, memory, disk, receive, transmit, workloadCpu, workloadMemory] = await limited(
    [
      nodes(r.cpu),
      nodes(r.memory),
      nodes(r.disk),
      nodes(r.receive),
      nodes(r.transmit),
      workloads(r.workloadCpu),
      workloads(r.workloadMemory),
    ],
    4,
  );
  const [memoryTotal, diskSize, volumeCapacity, volumeAvailable, restarts, notReady] =
    await limited(
      [
        at(q.memoryTotal),
        at(q.diskSize),
        at(q.volumeCapacity),
        at(q.volumeAvailable),
        at(q.restarts),
        at(q.notReady),
      ],
      4,
    );
  return buildCluster(
    { cpu, memory, disk, receive, transmit, workloadCpu, workloadMemory },
    { memoryTotal, diskSize, volumeCapacity, volumeAvailable, restarts, notReady },
    end,
  );
}
