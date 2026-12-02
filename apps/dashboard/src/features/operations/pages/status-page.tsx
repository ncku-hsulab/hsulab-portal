import { useIsFetching } from "@tanstack/react-query";
import { Activity, Boxes, Server, TriangleAlert } from "lucide-react";
import type { Crumb } from "@/components/breadcrumbs";
import { DataState, EmptyState, PageHeader } from "@/components/page-layout";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { useNestedPages } from "@/lib/nested-pages";
import { loadServiceStatus } from "../client";
import { StateDot } from "../status/charts";
import { loadMonitoring, type Monitoring } from "../status/client";
import { ClusterView } from "../status/cluster-view";
import { IncidentsView } from "../status/incidents-view";
import { ServiceRows, SummaryLine } from "../status/overview";
import { ServiceView } from "../status/service-view";
import { SectionLayout, withIcons } from "@/components/section-layout";
import { parseView, statusTabs, viewPath } from "../status/view-path";

const REFRESH_MS = 60_000;
const readView = (pathname: string) => parseView(pathname);

/**
 * 服務狀態: a calm summary line, then 服務 (uptime and response time per probed service),
 * 叢集 (nodes, workloads, volumes) and 事件 (outages in the last 30 days). Re-reads every
 * minute while the tab is visible.
 */
export function StatusPage({
  isAdmin,
  trail,
}: {
  isAdmin: boolean;
  /** The shell's breadcrumbs: 服務狀態 sits in whichever context one is in. */
  trail: Crumb[];
}) {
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
  // The cluster (node, namespace and pod names) is for administrators only.
  const asked = view.name === "tab" ? view.tab : "services";
  const tab = asked === "cluster" && !isAdmin ? "services" : asked;

  let body;
  // The section's own crumb goes back through history when it came from the list.
  const crumbs: Crumb[] = trail.map((crumb, index) =>
    index === trail.length - 1
      ? { ...crumb, onNavigate: () => back({ name: "tab", tab: "services" }) }
      : crumb,
  );
  if (view.name === "service")
    body = (
      <ServiceView
        id={view.id}
        range={view.range}
        tab={view.tab}
        crumbs={crumbs}
        onRange={(range) => replace({ ...view, range })}
        onTab={(tab) => replace({ ...view, tab })}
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
          description="設定 PROMETHEUS_URL 後，這裡會列出各服務。"
        />
      );
    else if (tab === "services")
      content = <Services monitoring={resource.value} onOpen={open} isAdmin={isAdmin} />;
    else if (tab === "cluster") content = <ClusterView />;
    else content = <IncidentsView onOpen={open} />;
    const header = (
      <PageHeader
        breadcrumbs={trail}
        title="服務狀態"
        status={
          monitoring?.configured ? (
            <SummaryLine services={monitoring.services} className="text-[14px] text-foreground" />
          ) : undefined
        }
        description="實驗室服務的可用率、回應時間與中斷紀錄。"
        refreshing={fetching && monitoring !== null}
      />
    );
    body = monitoring?.configured ? (
      <SectionLayout
        label="服務狀態分頁"
        title="服務狀態"
        crumbs={trail}
        header={header}
        value={tab}
        root="services"
        phoneRoot="list+content"
        onSelect={(next) => replace({ name: "tab", tab: next })}
        pages={withIcons(
          statusTabs
            .filter((item) => isAdmin || item.value !== "cluster")
            .map((item) => ({ value: item.value, label: item.label, href: item.path })),
          { services: Boxes, cluster: Server, incidents: TriangleAlert },
          Boxes,
        )}
      >
        {content}
      </SectionLayout>
    ) : (
      <>
        {header}
        {content}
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
