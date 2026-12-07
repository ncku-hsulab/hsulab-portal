import { useContentSwap } from "@ncku-hsulab/ui/loading";
import { Server } from "lucide-react";
import { EmptyState, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { Figure, LineChart, Sparkline, UsageBar, useScrub, type LineSeries } from "./charts";
import { loadCluster, type ClusterDetail } from "./client";
import {
  byNamespace,
  bytesText,
  chartCeiling,
  coresText,
  mountLabel,
  percentWhole,
  rateText,
  slotWindow,
  usageTone,
  windowText,
} from "./model";

const REFRESH_MS = 60_000;
type Node = ClusterDetail["nodes"][number];

/** 叢集: node curves, workloads, volumes and pod health, re-read every minute. */
export function ClusterView() {
  const [resource, reload] = useResource(
    loadCluster,
    ["status", "cluster"],
    true,
    false,
    REFRESH_MS,
  );
  const swap = useContentSwap(resource.status === "loading");
  if (resource.status !== "ready" || swap.hold)
    return (
      <PageState
        status={swap.hold ? "loading" : resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="value" caption groups={2} rows={4} />}
      />
    );
  const cluster = resource.value;
  return (
    <div className={swap.fade}>
      {cluster.nodes.length === 0 ? (
        <EmptyState icon={<Server />} title="沒有節點資料" />
      ) : (
        cluster.nodes.map((node) => (
          <NodeSection
            key={node.name}
            node={node}
            end={cluster.checkedAt}
            stepSeconds={cluster.nodeStepSeconds}
          />
        ))
      )}
      <Workloads cluster={cluster} />
      <Volumes volumes={cluster.volumes} />
      <Pods pods={cluster.pods} />
      <p className="mt-8 text-[12px] text-pretty text-muted-foreground">
        更新於 {formatShortDate(cluster.checkedAt)}
      </p>
    </div>
  );
}

function SectionTitle({ id, children }: { id: string; children: string }) {
  return (
    <h2 id={id} className="mb-4 text-[13px] font-medium text-muted-foreground">
      {children}
    </h2>
  );
}

function NodeSection({ node, end, stepSeconds }: { node: Node; end: string; stepSeconds: number }) {
  const id = `node-${node.name}`;
  const usedOf = (ratio: number | null, total: number | null) =>
    ratio === null || total === null
      ? undefined
      : `${bytesText(ratio * total)} / ${bytesText(total)}`;
  return (
    <section aria-labelledby={id} className="mb-10">
      <SectionTitle id={id}>{`節點 ${node.name}`}</SectionTitle>
      <div className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
        <UsageMetric label="CPU" trend={node.cpu} end={end} stepSeconds={stepSeconds} />
        <UsageMetric
          label="記憶體"
          trend={node.memory}
          end={end}
          stepSeconds={stepSeconds}
          detail={(value) => usedOf(value, node.memory.totalBytes)}
        />
        {node.disks.map((disk) => (
          <UsageMetric
            key={disk.mount}
            label={mountLabel(disk.mount)}
            trend={disk}
            end={end}
            stepSeconds={stepSeconds}
            detail={(value) => usedOf(value, disk.sizeBytes)}
          />
        ))}
        <NetworkMetric node={node} end={end} stepSeconds={stepSeconds} />
      </div>
    </section>
  );
}

/** A big current figure over its 24-hour curve; scrubbing the curve changes the figure. */
function UsageMetric({
  label,
  trend,
  end,
  stepSeconds,
  detail,
}: {
  label: string;
  trend: { now: number | null; series: (number | null)[] };
  end: string;
  stepSeconds: number;
  detail?: (value: number | null) => string | undefined;
}) {
  const scrub = useScrub(trend.series.length);
  const value = scrub.index === null ? trend.now : (trend.series[scrub.index] ?? null);
  const window =
    scrub.index === null
      ? null
      : slotWindow(Date.parse(end), stepSeconds, trend.series.length, scrub.index);
  return (
    <div className="min-w-0">
      <Figure
        label={window ? `${label} · ${windowText(window.start, window.end)}` : label}
        value={percentWhole(value)}
        detail={detail?.(value)}
        tone={usageTone(value)}
      />
      <LineChart
        series={[{ label, values: trend.series, tone: "ink" }]}
        ceiling={1}
        format={percentWhole}
        end={end}
        stepSeconds={stepSeconds}
        startLabel="24 小時前"
        summary={`${label}過去 24 小時用量，目前 ${percentWhole(trend.now)}`}
        scrub={scrub}
        height={56}
        readout="none"
        className="mt-3"
      />
    </div>
  );
}

function NetworkMetric({
  node,
  end,
  stepSeconds,
}: {
  node: Node;
  end: string;
  stepSeconds: number;
}) {
  const { receive, transmit } = node.network;
  const scrub = useScrub(receive.series.length);
  const at = (trend: typeof receive) =>
    scrub.index === null ? trend.now : (trend.series[scrub.index] ?? null);
  const series: LineSeries[] = [
    { label: "↓ 接收", values: receive.series, tone: "ink" },
    { label: "↑ 傳送", values: transmit.series, tone: "blue" },
  ];
  const window =
    scrub.index === null
      ? null
      : slotWindow(Date.parse(end), stepSeconds, receive.series.length, scrub.index);
  return (
    <div className="min-w-0">
      <Figure
        label={window ? `網路 · ${windowText(window.start, window.end)}` : "網路"}
        value={`↓ ${rateText(at(receive))}`}
        detail={`↑ ${rateText(at(transmit))}`}
      />
      <LineChart
        series={series}
        ceiling={chartCeiling([...receive.series, ...transmit.series])}
        format={rateText}
        end={end}
        stepSeconds={stepSeconds}
        startLabel="24 小時前"
        summary={`網路過去 24 小時，目前接收 ${rateText(receive.now)}、傳送 ${rateText(transmit.now)}`}
        scrub={scrub}
        height={56}
        readout="legend"
        className="mt-3"
      />
    </div>
  );
}

function Workloads({ cluster }: { cluster: ClusterDetail }) {
  return (
    <section aria-labelledby="workloads-title" className="mb-10">
      <SectionTitle id="workloads-title">工作負載</SectionTitle>
      {cluster.workloads.length === 0 && (
        <p className="text-[14px] text-muted-foreground">沒有工作負載資料。</p>
      )}
      <div className="grid gap-7">
        {byNamespace(cluster.workloads).map(({ namespace, items }) => (
          <div key={namespace}>
            <h3 className="mb-1 text-[12px] text-muted-foreground">{namespace}</h3>
            <table className="w-full table-fixed border-collapse text-[14px]">
              <caption className="sr-only">
                {namespace} 的 Deployment 與 StatefulSet：目前 CPU 與記憶體，以及 24 小時趨勢
              </caption>
              <thead className="sr-only sm:not-sr-only">
                <tr className="text-left text-[12px] text-muted-foreground">
                  <th scope="col" className="pb-1 font-normal">
                    名稱
                  </th>
                  <th scope="col" className="w-[30%] pb-1 font-normal sm:w-[24%]">
                    CPU
                  </th>
                  <th scope="col" className="w-[30%] pb-1 font-normal sm:w-[24%]">
                    記憶體
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((workload) => (
                  <tr key={workload.name}>
                    <th scope="row" className="py-2 pr-3 text-left font-normal">
                      <span className="block truncate" title={workload.name}>
                        {workload.name}
                      </span>
                      <span className="block text-[12px] text-muted-foreground">
                        {workload.kind === "statefulset" ? "StatefulSet" : "Deployment"}
                      </span>
                    </th>
                    <WorkloadCell text={coresText(workload.cpu.now)} values={workload.cpu.series} />
                    <WorkloadCell
                      text={bytesText(workload.memory.now)}
                      values={workload.memory.series}
                    />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      </div>
    </section>
  );
}

function WorkloadCell({ text, values }: { text: string; values: (number | null)[] }) {
  return (
    <td className="py-2 pr-2 align-middle">
      <span className="block font-medium tabular-nums">{text}</span>
      <Sparkline values={values} className="mt-0.5 h-4 w-full max-w-28" />
    </td>
  );
}

function Volumes({ volumes }: { volumes: ClusterDetail["volumes"] }) {
  return (
    <section aria-labelledby="volumes-title" className="mb-10">
      <SectionTitle id="volumes-title">磁碟區</SectionTitle>
      {volumes.length === 0 && (
        <p className="text-[14px] text-muted-foreground">沒有磁碟區資料。</p>
      )}
      <ul className="grid gap-6">
        {volumes.map((group) => {
          const used = 1 - group.availableBytes / group.capacityBytes;
          const tone = usageTone(used);
          return (
            <li key={group.claims.map((claim) => `${claim.namespace}/${claim.name}`).join(",")}>
              <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
                <ul className="min-w-0 text-[14px] [overflow-wrap:anywhere]">
                  {group.claims.map((claim) => (
                    <li key={`${claim.namespace}/${claim.name}`}>{claim.name}</li>
                  ))}
                </ul>
                <p className="text-[13px] text-muted-foreground tabular-nums">
                  可用{" "}
                  <span
                    className={cn("font-medium text-foreground", tone !== "good" && "text-warning")}
                  >
                    {bytesText(group.availableBytes)}
                  </span>{" "}
                  / 共 {bytesText(group.capacityBytes)}
                </p>
              </div>
              <div className="mt-2">
                <UsageBar value={used} tone={tone} />
              </div>
              <p className="mt-1.5 text-[12px] text-muted-foreground">
                {[...new Set(group.claims.map((claim) => claim.namespace))].join("、")}
                {group.claims.length > 1 && ` · ${group.claims.length} 個磁碟區共用同一個檔案系統`}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Pods({ pods }: { pods: ClusterDetail["pods"] }) {
  return (
    <section aria-labelledby="pods-title">
      <SectionTitle id="pods-title">{`Pod · ${pods.namespace}`}</SectionTitle>
      <dl className="grid gap-2 text-[14px]">
        <div className="flex items-baseline justify-between gap-3">
          <dt className="text-muted-foreground">未就緒</dt>
          <dd className={cn("text-right", pods.notReady.length > 0 && "text-destructive")}>
            {pods.notReady.length === 0 ? "無" : pods.notReady.join("、")}
          </dd>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <dt className="text-muted-foreground">24 小時內重新啟動</dt>
          <dd className={cn("tabular-nums", pods.restarts.total > 0 && "text-warning")}>
            {pods.restarts.total === 0 ? "無" : `${pods.restarts.total} 次`}
          </dd>
          {pods.restarts.pods.length > 0 && (
            <dd className="w-full text-[13px] [overflow-wrap:anywhere] text-muted-foreground">
              {pods.restarts.pods.map((pod) => `${pod.name} ×${pod.count}`).join("、")}
            </dd>
          )}
        </div>
      </dl>
    </section>
  );
}
