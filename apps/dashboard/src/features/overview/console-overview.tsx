import { getAdminApps } from "@/api/client";
import { PageHeader } from "@/components/page-layout";
import { loadAppRoutes } from "@/features/app-routes/client";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { listMachines } from "@/features/connect/api/client";
import { useConnect } from "@/features/connect/lib/query";
import { getInbox } from "@/features/notifications/client";
import { inboxKey } from "@/features/notifications/notification-bell";
import { auditList } from "@/features/operations/audit-list";
import { loadMonitoring } from "@/features/operations/status/client";
import { userList } from "@/features/users/lib/user-list";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { consoleAttention } from "./model";
import { AttentionList, OverviewRow, OverviewSection, rowList, SectionState } from "./parts";
import { ServiceSummaryRows } from "./workspace-overview";

/**
 * 管理總覽 (docs/CONSOLE-IA.md §5): firing alerts, routes and gateways out of sync, expiring
 * certificates, accounts waiting to start, service health and the latest audit events. Only
 * existing reads, shared with the pages each item links to.
 */
export function ConsoleOverview() {
  const [alerts] = useResource(
    (signal) => getInbox({ category: "alerts" }, signal),
    [...inboxKey, "overview", "alerts"],
  );
  const users = useCursorList(userList(""));
  const [routes] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  const [monitoring] = useResource(loadMonitoring, ["status", "monitoring"], true);
  const services =
    monitoring.status === "ready" && monitoring.value.configured ? monitoring.value.services : null;
  const attention = consoleAttention({
    alerts: alerts.status === "ready" ? alerts.value.items.filter((item) => !item.readAt) : null,
    pendingUsers:
      users.status === "ready"
        ? users.items.filter((user) => user.status === "PENDING").length
        : null,
    sync: routes.status === "ready" ? routes.value.sync : null,
    services,
  });
  const waiting =
    alerts.status === "loading" || users.status === "loading" || routes.status === "loading";

  return (
    <>
      <PageHeader title="管理總覽" description="實驗室的服務、成員與需要處理的問題。" />
      <div className="grid gap-x-10 gap-y-9 lg:grid-cols-2">
        <OverviewSection title="需要處理" className="lg:col-span-2">
          <AttentionList items={attention} loading={waiting} empty="目前沒有告警或待處理的事。" />
        </OverviewSection>
        <OverviewSection title="服務狀態" more={{ href: "/status", label: "服務狀態" }}>
          {monitoring.status !== "ready" ? (
            <SectionState status={monitoring.status} error="服務狀態暫時無法載入。" />
          ) : !services ? (
            <p className="px-1 py-3 text-[14px] text-muted-foreground">尚未設定服務監控。</p>
          ) : (
            <ServiceSummaryRows services={services} />
          )}
        </OverviewSection>
        <LabCounts />
        <OverviewSection
          title="最新稽核紀錄"
          more={{ href: "/admin/audit", label: "稽核紀錄" }}
          className="lg:col-span-2"
        >
          <LatestAudit />
        </OverviewSection>
      </div>
    </>
  );
}

/** How much the lab runs: apps, routes, machines; each opens its list. */
function LabCounts() {
  const connectUp = useConnectAvailability() === "up";
  const [apps] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const [routes] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  const [machines] = useConnect(["machines", "all"], (signal) => listMachines("all", signal), {
    enabled: connectUp,
  });
  const count = (status: string, value: number | undefined) =>
    status === "ready" && value !== undefined ? `${value}` : "…";
  const online =
    machines.status === "ready" ? machines.value.items.filter((item) => item.online).length : 0;
  return (
    <OverviewSection title="實驗室資源">
      <ul className={rowList}>
        <OverviewRow
          href="/admin/apps"
          title="應用目錄"
          trailing={count(apps.status, apps.status === "ready" ? apps.value.length : undefined)}
        />
        <OverviewRow
          href="/admin/routes"
          title="應用路由"
          trailing={count(
            routes.status,
            routes.status === "ready" ? routes.value.routes.length : undefined,
          )}
        />
        {connectUp && (
          <OverviewRow
            href="/admin/connect"
            title="HsuLab Connect 機器"
            detail={machines.status === "ready" ? `${online} 台在線上` : undefined}
            trailing={count(
              machines.status,
              machines.status === "ready" ? machines.value.items.length : undefined,
            )}
          />
        )}
      </ul>
    </OverviewSection>
  );
}

function LatestAudit() {
  const audit = useCursorList(auditList);
  if (audit.status !== "ready")
    return <SectionState status={audit.status} error="稽核紀錄暫時無法載入。" />;
  if (!audit.items.length)
    return <p className="px-1 py-3 text-[14px] text-muted-foreground">還沒有稽核紀錄。</p>;
  return (
    <ul className={rowList}>
      {audit.items.slice(0, 6).map((event) => (
        <OverviewRow
          key={event.id}
          href="/admin/audit"
          tone={event.outcome === "failure" ? "bad" : undefined}
          title={<span className="font-mono text-[13px]">{event.action}</span>}
          detail={[event.actorName ?? "系統", event.targetType].join(" · ")}
          trailing={formatShortDate(event.createdAt)}
        />
      ))}
    </ul>
  );
}
