import { NetworkView, WafView } from "../status/edge-view";
import { useIsFetching } from "@tanstack/react-query";
import { Activity, Boxes, Server, TriangleAlert, Network, ShieldCheck } from "lucide-react";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useContentSwap, useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { loadServiceStatus } from "../client";
import { loadMonitoring, type Monitoring } from "../status/client";
import { ClusterView } from "../status/cluster-view";
import { IncidentsView } from "../status/incidents-view";
import { ServiceSections, SummaryLine } from "../status/overview";
import { ServiceView } from "../status/service-view";
import { SectionLayout, withIcons } from "@ncku-hsulab/ui/section-layout";
import { parseView, statusTabs, viewPath, wafPage } from "../status/view-path";

const REFRESH_MS = 60_000;
const readView = (pathname: string) => parseView(pathname);

/**
 * 服務狀態: a calm summary line, then 服務 (uptime and response time per probed service),
 * 叢集 (nodes, workloads, volumes) and 事件 (outages in the last 30 days). Re-reads every
 * minute while the tab is visible.
 */
export function StatusPage({
  isAdmin,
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
  const { view, go, replace } = useNestedPages(readView, viewPath);
  // The page's frame changes once monitoring is known (tabs), so PageState alone cannot hold and
  // fade across it.
  const swap = useContentSwap(resource.status === "loading");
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
  const tab = (asked === "cluster" || asked === "waf") && !isAdmin ? "services" : asked;

  let body;
  // The section's own crumb goes back through history when it came from the list.
  if (view.name === "service")
    body = (
      <ServiceView
        id={view.id}
        range={view.range}
        tab={view.tab}
        onRange={(range) => replace({ ...view, range })}
        onTab={(tab) => replace({ ...view, tab })}
      />
    );
  else {
    const monitoring = resource.status === "ready" && !swap.hold ? resource.value : null;
    const query = tab === "waf" && view.name === "tab" ? (view.waf ?? "") : "";
    const sub = query ? wafPage(query) : null;
    const target = (waf: string) => ({ name: "tab" as const, tab: "waf" as const, waf });
    let ready;
    if (resource.status !== "ready" || swap.hold) ready = null;
    else if (!resource.value.configured)
      ready = (
        <EmptyState
          icon={<Activity />}
          title="尚未設定監控"
          info="設定 PROMETHEUS_URL 後，這裡會列出各服務。"
        />
      );
    else if (tab === "services")
      ready = <Services monitoring={resource.value} onOpen={open} isAdmin={isAdmin} />;
    else if (tab === "network") ready = <NetworkView />;
    else if (tab === "waf")
      ready = (
        <>
          {sub && (
            <PageHeader
              title={sub.title}
              phoneTitle="bar"
              className="md:sticky md:top-[var(--section-tabs-height,0px)] md:z-10 md:-mt-4 md:mb-0 md:flex md:items-center md:gap-2 md:bg-background md:[&>div:first-child]:mb-0 md:[&>div:first-child]:w-28 md:max-lg:[&>div:first-child]:hidden"
            />
          )}
          <WafView
            query={query}
            go={(q) => {
              const from = new URLSearchParams(query),
                to = new URLSearchParams(q);
              if ((from.has("event") && to.has("event")) || (to.has("before") && !to.has("event")))
                replace(target(q));
              else go(target(q));
            }}
          />
        </>
      );
    else if (tab === "cluster") ready = <ClusterView />;
    else ready = <IncidentsView onOpen={open} />;
    // One PageState for both states: a placeholder that showed keeps its minimum and fades.
    const content = (
      <PageState
        status={swap.hold ? "loading" : resource.status}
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
      >
        {ready}
      </PageState>
    );
    const header = (
      <PageHeader
        phoneTitle="bar"
        title="服務狀態"
        status={
          monitoring?.configured ? (
            <SummaryLine services={monitoring.services} className="text-[14px] text-foreground" />
          ) : undefined
        }
        refreshing={fetching && monitoring !== null}
      />
    );
    body = monitoring?.configured ? (
      <SectionLayout
        label="服務狀態分頁"
        below={sub}
        title="服務狀態"
        header={sub ? null : header}
        value={tab}
        root="services"
        phoneRoot="list+content"
        onSelect={(next) => replace({ name: "tab", tab: next })}
        pages={withIcons(
          statusTabs
            .filter((item) => isAdmin || (item.value !== "cluster" && item.value !== "waf"))
            .map((item) => ({ value: item.value, label: item.label, href: item.path })),
          {
            services: Boxes,
            cluster: Server,
            incidents: TriangleAlert,
            network: Network,
            waf: ShieldCheck,
          },
          Boxes,
        )}
      >
        <div className={swap.fade}>{content}</div>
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
      className={
        view.name === "tab" && tab === "waf" && view.waf
          ? "md:-mt-4 lg:-mt-8 lg:[--sticky-top:0px]"
          : undefined
      }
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

/** A working component says nothing (DESIGN.md §6, level 0); the others say what is wrong. */
const dependencyState = {
  operational: null,
  unavailable: ["無法連線", "bad"],
  disabled: ["未啟用", "none"],
} as const;

/** Portal's own database, storage and mail: checked directly, not through Prometheus. */
function Dependencies() {
  const [resource] = useResource(loadServiceStatus, ["admin", "status"], true, false, REFRESH_MS);
  if (resource.status !== "ready") return null;
  return (
    <Section caption="Portal 元件">
      {resource.value.services.map((service) => {
        const state = dependencyState[service.status];
        return (
          <ValueRow
            key={service.key}
            label={service.label}
            value={state?.[0]}
            tone={state?.[1] === "bad" ? "bad" : "default"}
          />
        );
      })}
    </Section>
  );
}
