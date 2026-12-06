import { useIsFetching } from "@tanstack/react-query";
import { Activity, Boxes, Server, TriangleAlert } from "lucide-react";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { loadServiceStatus } from "../client";
import { StateDot } from "../status/charts";
import { loadMonitoring, type Monitoring } from "../status/client";
import { ClusterView } from "../status/cluster-view";
import { IncidentsView } from "../status/incidents-view";
import { ServiceSections, SummaryLine } from "../status/overview";
import { ServiceView } from "../status/service-view";
import { SectionLayout, withIcons } from "@ncku-hsulab/ui/section-layout";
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
  const serviceRows = useRememberedCount(
    "status-services",
    resource.status === "ready" && resource.value.configured
      ? Math.ceil(resource.value.services.length / 2)
      : undefined,
    4,
  );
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
        <PageState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
          skeleton={
            <ListSkeleton
              shape={{ leading: "none", detail: true, chevron: true }}
              caption
              groups={2}
              rows={serviceRows}
            />
          }
        />
      );
    else if (!resource.value.configured)
      content = (
        <EmptyState
          icon={<Activity />}
          title="尚未設定監控"
          info="設定 PROMETHEUS_URL 後，這裡會列出各服務。"
        />
      );
    else if (tab === "services")
      content = <Services monitoring={resource.value} onOpen={open} isAdmin={isAdmin} />;
    else if (tab === "cluster") content = <ClusterView />;
    else content = <IncidentsView onOpen={open} />;
    const header = (
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={trail}
        title="服務狀態"
        status={
          monitoring?.configured ? (
            <SummaryLine services={monitoring.services} className="text-[14px] text-foreground" />
          ) : undefined
        }
        info="實驗室服務的可用率、回應時間與中斷紀錄。"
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
      <ServiceSections
        services={monitoring.services}
        historyEnd={monitoring.historyEnd}
        stepSeconds={monitoring.historyStepSeconds}
        onOpen={onOpen}
        footer={`更新於 ${formatShortDate(monitoring.checkedAt)}`}
      />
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
    <Section
      caption="Portal 元件"
      info="Portal 自己的資料庫、儲存與寄信，直接檢查，不經 Prometheus。"
    >
      {resource.value.services.map((service) => {
        const [label, tone] = dependencyState[service.status];
        return (
          <ValueRow
            key={service.key}
            leading={<StateDot tone={tone} className="mx-[3px]" />}
            label={service.label}
            value={label}
            tone={tone === "bad" ? "bad" : "default"}
          />
        );
      })}
    </Section>
  );
}
