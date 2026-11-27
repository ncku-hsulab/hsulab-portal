import { Activity } from "lucide-react";
import { DataState, EmptyState, PageHeader, RefreshButton } from "@/components/page-layout";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { useNestedPages } from "@/lib/nested-pages";
import { loadServiceStatus } from "../client";
import { StateDot } from "../status/charts";
import { loadMonitoring, type Monitoring } from "../status/client";
import { ClusterSection, ServiceRows, SummaryLine } from "../status/overview";
import { ServiceView } from "../status/service-view";

const BASE = "/admin/status";
const REFRESH_MS = 60_000;
type View = { name: "list" } | { name: "service"; id: string };

function parseView(pathname: string): View {
  const id = pathname.slice(BASE.length).split("/").filter(Boolean)[0];
  return id ? { name: "service", id: decodeURIComponent(id) } : { name: "list" };
}
const viewPath = (view: View) =>
  view.name === "list" ? BASE : `${BASE}/${encodeURIComponent(view.id)}`;

/**
 * 服務狀態: uptime and response time of every probed service (Prometheus), then cluster
 * resources and Portal's own dependencies. Re-reads every minute while the tab is visible.
 */
export function StatusPage() {
  const [resource, reload] = useResource(
    loadMonitoring,
    ["admin", "status", "monitoring"],
    true,
    false,
    REFRESH_MS,
  );
  const { view, go, back } = useNestedPages(parseView, viewPath);

  let content;
  if (view.name === "service")
    content = <ServiceView id={view.id} onBack={() => back({ name: "list" })} />;
  else
    content = (
      <>
        <PageHeader
          title="服務狀態"
          actions={
            <RefreshButton
              onClick={reload}
              refreshing={resource.status === "ready" && resource.refreshing}
            />
          }
        />
        {resource.status !== "ready" ? (
          <DataState
            status={resource.status}
            message={resource.status === "error" ? resource.message : undefined}
            onRetry={reload}
          />
        ) : (
          <Overview monitoring={resource.value} onOpen={(id) => go({ name: "service", id })} />
        )}
        <Dependencies />
      </>
    );
  return (
    <ViewTransition
      viewKey={viewPath(view)}
      depth={view.name === "list" ? 0 : 1}
      className="max-w-3xl"
    >
      {content}
    </ViewTransition>
  );
}

function Overview({
  monitoring,
  onOpen,
}: {
  monitoring: Monitoring;
  onOpen: (id: string) => void;
}) {
  if (!monitoring.configured)
    return (
      <EmptyState
        icon={<Activity />}
        title="尚未設定監控"
        description="Portal 需要 PROMETHEUS_URL 才能顯示可用率與回應時間；設定後會在這裡列出各服務。"
      />
    );
  return (
    <>
      <SummaryLine services={monitoring.services} />
      <ServiceRows
        services={monitoring.services}
        historyEnd={monitoring.historyEnd}
        stepSeconds={monitoring.historyStepSeconds}
        onOpen={onOpen}
      />
      <p className="mt-3 text-[12px] text-muted-foreground">
        右側為 30 天可用率；色條每格 8 小時。更新於 {formatShortDate(monitoring.checkedAt)}
      </p>
      <ClusterSection cluster={monitoring.cluster} />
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
