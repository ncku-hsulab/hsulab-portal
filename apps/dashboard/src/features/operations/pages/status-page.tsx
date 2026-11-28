import { useIsFetching } from "@tanstack/react-query";
import { Activity } from "lucide-react";
import { DataState, EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { useNestedPages } from "@/lib/nested-pages";
import { queryClient } from "@/lib/query-client";
import { loadServiceStatus } from "../client";
import { StateDot } from "../status/charts";
import { loadMonitoring, type Monitoring } from "../status/client";
import { ClusterView } from "../status/cluster-view";
import { IncidentsView } from "../status/incidents-view";
import { ServiceRows, SummaryLine } from "../status/overview";
import { ServiceView } from "../status/service-view";
import { StatusTabs } from "../status/tabs";
import { parseView, viewPath } from "../status/view-path";

const REFRESH_MS = 60_000;
const readView = (pathname: string) => parseView(pathname);

/**
 * 服務狀態: a calm summary line, then 服務 (uptime and response time per probed service),
 * 叢集 (nodes, workloads, volumes) and 事件 (outages in the last 30 days). Re-reads every
 * minute while the tab is visible.
 */
export function StatusPage({ isAdmin }: { isAdmin: boolean }) {
  const [resource, reload] = useResource(
    loadMonitoring,
    ["status", "monitoring"],
    true,
    false,
    REFRESH_MS,
  );
  const { view, go, replace, back } = useNestedPages(readView, viewPath);
  const open = (id: string) => go({ name: "service", id, range: "24h" });
  const fetching =
    useIsFetching({ queryKey: ["status"] }) + useIsFetching({ queryKey: ["admin", "status"] }) > 0;
  // Every tab's reading, not only the summary: the open tab is the one being looked at.
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["status"] });
    if (isAdmin) void queryClient.invalidateQueries({ queryKey: ["admin", "status"] });
  };
  // The cluster (node, namespace and pod names) is for administrators only.
  const asked = view.name === "tab" ? view.tab : "services";
  const tab = asked === "cluster" && !isAdmin ? "services" : asked;

  let body;
  if (view.name === "service")
    body = (
      <ServiceView
        id={view.id}
        range={view.range}
        onRange={(range) => replace({ ...view, range })}
        onBack={() => back({ name: "tab", tab: "services" })}
      />
    );
  else {
    const monitoring = resource.status === "ready" ? resource.value : null;
    let content;
    if (resource.status !== "ready")
      content = (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      );
    else if (!resource.value.configured)
      content = (
        <EmptyState
          icon={<Activity />}
          title="尚未設定監控"
          description="Portal 需要 PROMETHEUS_URL 才能顯示可用率與回應時間；設定後會在這裡列出各服務。"
        />
      );
    else if (tab === "services")
      content = <Services monitoring={resource.value} onOpen={open} isAdmin={isAdmin} />;
    else if (tab === "cluster") content = <ClusterView />;
    else content = <IncidentsView onOpen={open} />;
    body = (
      <>
        <PageHeader
          title="服務狀態"
          actions={<RefreshButton onClick={refresh} refreshing={fetching && monitoring !== null} />}
        />
        {monitoring?.configured && <SummaryLine services={monitoring.services} />}
        {monitoring?.configured && (
          <StatusTabs
            value={tab}
            admin={isAdmin}
            onChange={(next) => replace({ name: "tab", tab: next })}
          />
        )}
        <ViewTransition viewKey={tab} depth={0} sequential>
          {content}
        </ViewTransition>
      </>
    );
  }
  return (
    <ViewTransition
      viewKey={view.name === "service" ? `service:${view.id}` : "tabs"}
      depth={view.name === "service" ? 1 : 0}
      className="max-w-3xl"
    >
      {body}
    </ViewTransition>
  );
}

function Services({
  monitoring,
  onOpen,
  isAdmin,
}: {
  monitoring: Extract<Monitoring, { configured: true }>;
  onOpen: (id: string) => void;
  isAdmin: boolean;
}) {
  return (
    <>
      <ServiceRows
        services={monitoring.services}
        historyEnd={monitoring.historyEnd}
        stepSeconds={monitoring.historyStepSeconds}
        onOpen={onOpen}
      />
      <p className="mt-3 text-[12px] text-pretty text-muted-foreground">
        曲線為 24 小時回應時間；右側為 30 天可用率，色條每格 8 小時。更新於{" "}
        {formatShortDate(monitoring.checkedAt)}
      </p>
      {isAdmin && <Dependencies />}
    </>
  );
}

const dependencyState = {
  operational: ["正常", "good"],
  unavailable: ["無法連線", "bad"],
  disabled: ["未啟用", "none"],
} as const;

/** Portal's own database, storage and mail: checked directly, not through Prometheus. */
function Dependencies() {
  const [resource] = useResource(loadServiceStatus, ["admin", "status"], true, false, REFRESH_MS);
  if (resource.status !== "ready") return null;
  return (
    <section className="mt-10" aria-labelledby="dependencies-title">
      <h2 id="dependencies-title" className="mb-3 text-[13px] font-medium text-muted-foreground">
        Portal 元件
      </h2>
      <ul className="grid gap-2 text-[14px]">
        {resource.value.services.map((service) => {
          const [label, tone] = dependencyState[service.status];
          return (
            <li key={service.key} className="flex items-center gap-2.5">
              <StateDot tone={tone} />
              <span className="flex-1">{service.label}</span>
              <span className={tone === "bad" ? "text-destructive" : "text-muted-foreground"}>
                {label}
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
