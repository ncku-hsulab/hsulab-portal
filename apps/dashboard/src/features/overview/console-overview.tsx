import { getAdminApps } from "@/api/client";
import { PageHeader } from "@/components/page-layout";
import { loadAppRoutes } from "@/features/app-routes/client";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { listMachines } from "@/features/connect/api/client";
import { useConnect } from "@/features/connect/lib/query";
import { getInbox } from "@/features/notifications/client";
import { inboxKey } from "@/features/notifications/notification-bell";
import { auditList } from "@/features/operations/audit-list";
import { actorText } from "@/features/operations/audit/present";
import { backupAge, backupScheduleLabel, loadBackups } from "@/features/operations/client";
import { loadMonitoring } from "@/features/operations/status/client";
import { countUsers } from "@/features/users/lib/user-list";
import { auditActionLabel, auditTargetLabel } from "@/lib/audit-labels";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useResource } from "@/hooks/use-resource";
import { formatShortDate } from "@/lib/format-date";
import { consoleAttention } from "./model";
import { AttentionList, OverviewRow, OverviewSection, rowList, SectionState } from "./parts";
import { overallSummary } from "@/features/operations/status/model";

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
  const [pending] = useResource(
    (signal) => countUsers({ status: "PENDING" }, signal),
    ["admin", "users", "count", "pending"],
    true,
  );
  const [passkeyless] = useResource(
    (signal) => countUsers({ status: "ACTIVE", passkey: "no" }, signal),
    ["admin", "users", "count", "passkeyless"],
    true,
  );
  const [backups] = useResource(loadBackups, ["admin", "status", "backups"], true);
  const [routes] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  const [monitoring] = useResource(loadMonitoring, ["status", "monitoring"], true);
  const services =
    monitoring.status === "ready" && monitoring.value.configured ? monitoring.value.services : null;
  const attention = consoleAttention({
    alerts: alerts.status === "ready" ? alerts.value.items.filter((item) => !item.readAt) : null,
    pendingUsers: pending.status === "ready" ? pending.value : null,
    passkeyless: passkeyless.status === "ready" ? passkeyless.value : null,
    overdueBackups:
      backups.status === "ready" && backups.value.configured
        ? backups.value.schedules.flatMap((schedule) => {
            const age = backupAge(schedule);
            return age.overdue ? [{ name: backupScheduleLabel(schedule.name), age: age.text }] : [];
          })
        : null,
    sync: routes.status === "ready" ? routes.value.sync : null,
    services,
  });
  const waiting =
    alerts.status === "loading" || pending.status === "loading" || routes.status === "loading";

  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={[{ label: "管理主控台", href: "/admin" }]}
        title="管理總覽"
        info="實驗室的服務、成員與需要處理的問題。"
      />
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
        <LabCounts
          pending={pending.status === "ready" ? pending.value : undefined}
          passkeyless={passkeyless.status === "ready" ? passkeyless.value : undefined}
        />
        <OverviewSection title="備份" more={{ href: "/admin/system", label: "系統設定" }}>
          {backups.status !== "ready" ? (
            <SectionState status={backups.status} error="備份狀態暫時無法載入。" />
          ) : !backups.value.configured || !backups.value.schedules.length ? (
            <p className="px-1 py-3 text-[14px] text-muted-foreground">
              {backups.value.configured ? "監控中找不到備份排程。" : "尚未設定監控。"}
            </p>
          ) : (
            <ul className={rowList}>
              {backups.value.schedules.map((schedule) => {
                const age = backupAge(schedule);
                return (
                  <OverviewRow
                    key={schedule.name}
                    href="/admin/system"
                    tone={age.overdue ? "bad" : "good"}
                    title={backupScheduleLabel(schedule.name)}
                    trailing={`上次成功 ${age.text}`}
                  />
                );
              })}
            </ul>
          )}
        </OverviewSection>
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

/** How much the lab runs: members, apps, routes, machines; each opens its list. */
function LabCounts({ pending, passkeyless }: { pending?: number; passkeyless?: number }) {
  const connectUp = useConnectAvailability() === "up";
  const [members] = useResource(
    (signal) => countUsers({}, signal),
    ["admin", "users", "count", "all"],
    true,
  );
  const total = members.status === "ready" ? members.value : undefined;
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
          href="/admin/users"
          title="成員"
          detail={
            pending === undefined
              ? undefined
              : [pending && `${pending} 個待啟用`, passkeyless && `${passkeyless} 位沒有 Passkey`]
                  .filter(Boolean)
                  .join(" · ") || "全部已啟用並設定 Passkey"
          }
          trailing={total === undefined ? "…" : `${total}`}
        />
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
          title={auditActionLabel(event.action)}
          detail={[actorText(event), auditTargetLabel(event.targetType)].join(" · ")}
          trailing={formatShortDate(event.createdAt)}
        />
      ))}
    </ul>
  );
}

const toneOf = { good: "good", bad: "bad", none: "quiet", warn: "warn" } as const;

function ServiceSummaryRows({
  services,
}: {
  services: { id: string; name: string; state: "up" | "down" | "unknown" }[];
}) {
  const summary = overallSummary(services);
  const down = services.filter((service) => service.state === "down");
  return (
    <ul className={rowList}>
      <OverviewRow
        href="/status"
        tone={toneOf[summary.tone]}
        title={summary.text}
        detail={`${services.length} 個服務受監控`}
      />
      {down.slice(0, 4).map((service) => (
        <OverviewRow
          key={service.id}
          href={`/status/${encodeURIComponent(service.id)}`}
          tone="bad"
          title={service.name}
          detail="無法連線"
        />
      ))}
    </ul>
  );
}
