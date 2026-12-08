import { CircleCheck } from "lucide-react";
import { getAdminApps } from "@/api/client";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { loadAppRoutes } from "@/features/app-routes/client";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { listMachines } from "@/features/connect/api/client";
import { useConnect } from "@/features/connect/lib/query";
import { getNasOverview } from "@/features/nas/client";
import { loadMailboxAdmin } from "@/features/mailbox-admin/client";
import { auditList } from "@/features/operations/audit-list";
import { actorText } from "@/features/operations/audit/present";
import { backupAge, backupScheduleLabel, loadBackups } from "@/features/operations/client";
import { loadMonitoring } from "@/features/operations/status/client";
import { countUsers } from "@/features/users/lib/user-list";
import { auditActionLabel, auditTargetLabel } from "@/lib/audit-labels";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useResource } from "@/hooks/use-resource";
import { consoleAttention, backupTile, importantActivity, serviceTile } from "./model";
import { loadActiveAlerts } from "./client";
import {
  AttentionRows,
  HealthTile,
  OverviewNote,
  OverviewRow,
  OverviewSection,
  SectionState,
} from "./parts";

/**
 * 管理總覽, for a lab administrator who checks in once a day (DESIGN.md §2.1, §2.2):
 *
 * 1. 需要處理: only what needs someone now. Nothing to do is one quiet line.
 * 2. Four health tiles (服務, 備份, Connect 機器, 成員), each a link to its page.
 * 3. Two columns of equal weight: 最近活動 (audit events worth a look) and 資源 (what the lab
 *    keeps, each a link). Both share the tiles' column edges and gutter.
 *
 * Only existing reads, shared with the pages each item links to.
 */
export function ConsoleOverview() {
  const [alerts] = useResource(loadActiveAlerts, ["admin", "alerts", "active"], true);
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
  const [members] = useResource(
    (signal) => countUsers({}, signal),
    ["admin", "users", "count", "all"],
    true,
  );
  const [backups] = useResource(loadBackups, ["admin", "status", "backups"], true);
  const [routes] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  const [apps] = useResource(getAdminApps, ["admin", "apps"], true, true);
  const [mailboxes] = useResource(loadMailboxAdmin, ["admin", "mailboxes"], true, true);
  const [nas] = useResource(getNasOverview, ["nas", "admin"], true, true);
  const [monitoring] = useResource(loadMonitoring, ["status", "monitoring"], true);

  const services =
    monitoring.status === "ready" && monitoring.value.configured ? monitoring.value.services : null;
  const backupSchedules =
    backups.status === "ready" && backups.value.configured ? backups.value.schedules : null;
  const attention = consoleAttention({
    firingAlerts: alerts.status === "ready" ? alerts.value : null,
    pendingUsers: pending.status === "ready" ? pending.value : null,
    overdueBackups: backupSchedules?.flatMap((schedule) => {
      const age = backupAge(schedule);
      return age.overdue ? [{ name: backupScheduleLabel(schedule.name), age: age.text }] : [];
    }),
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
      <div className="grid gap-8">
        {waiting || attention.length > 0 ? (
          <OverviewSection title="需要處理">
            <SectionState
              status={waiting && !attention.length ? "loading" : "ready"}
              error=""
              rows={1}
            >
              <AttentionRows items={attention} />
            </SectionState>
          </OverviewSection>
        ) : (
          <p className="flex items-center gap-2 px-4 text-[15px] text-muted-foreground">
            <CircleCheck className="size-4 shrink-0" aria-hidden />
            目前沒有需要處理的事。
          </p>
        )}
        <HealthTiles
          service={serviceTile({
            status: monitoring.status,
            services,
          })}
          backup={backupTile({
            status: backups.status,
            schedules: backupSchedules,
          })}
          pending={pending.status === "ready" ? pending.value : undefined}
          passkeyless={passkeyless.status === "ready" ? passkeyless.value : undefined}
          members={members.status === "ready" ? members.value : undefined}
        />
        <div className="grid gap-8 lg:grid-cols-2 lg:gap-x-6">
          <RecentActivity />
          <Resources
            loading={[apps, routes, mailboxes, nas].some((read) => read.status === "loading")}
            apps={count(apps)}
            routes={count(routes, (value) => value.routes.length)}
            mailboxes={count(mailboxes, (value) => value.mailboxes.length)}
            nas={nas.status === "ready" ? nas.value : nas.status === "error" ? "—" : undefined}
          />
        </div>
      </div>
    </>
  );
}

/** 服務, 備份, Connect 機器, 成員: four tiles in one row from 1024 px, one column on phones. */
function HealthTiles({
  service,
  backup,
  pending,
  passkeyless,
  members,
}: {
  service: ReturnType<typeof serviceTile>;
  backup: ReturnType<typeof backupTile>;
  pending: number | undefined;
  passkeyless: number | undefined;
  members: number | undefined;
}) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 lg:gap-x-6">
      <HealthTile href="/status" label="服務" {...service} />
      <HealthTile href="/admin/system" label="備份" {...backup} />
      <ConnectTile />
      <HealthTile
        href="/admin/users"
        label="成員"
        value={members === undefined ? "…" : `${members}`}
        unit={members === undefined ? undefined : "位"}
        footnote={
          pending
            ? `${pending} 位待啟用`
            : passkeyless
              ? `${passkeyless} 位沒有 Passkey`
              : undefined
        }
      />
    </div>
  );
}

/** Connect 機器: how many are online of how many there are. Quiet when Connect is not answering. */
function ConnectTile() {
  const connectUp = useConnectAvailability() === "up";
  const [machines] = useConnect(["machines", "all"], (signal) => listMachines("all", signal), {
    enabled: connectUp,
  });
  if (!connectUp) {
    return (
      <HealthTile href="/admin/connect" label="Connect 機器" value="—" footnote="暫時無法連線" />
    );
  }
  if (machines.status !== "ready") {
    return <HealthTile href="/admin/connect" label="Connect 機器" value="…" />;
  }
  const online = machines.value.items.filter((item) => item.online).length;
  return (
    <HealthTile
      href="/admin/connect"
      label="Connect 機器"
      value={`${online}`}
      unit="台在線"
      footnote={`共 ${machines.value.items.length} 台`}
    />
  );
}

/** 最近活動: the audit events an administrator should look at (changes, approvals, failures). */
function RecentActivity() {
  const audit = useCursorList(auditList);
  const events = audit.status === "ready" ? importantActivity(audit.items) : [];
  return (
    <OverviewSection
      title="最近活動"
      more={{ href: "/admin/audit", label: "稽核紀錄" }}
      className="h-full [&>ul]:h-full"
    >
      <SectionState status={audit.status} error="稽核紀錄暫時無法載入。" rows={4}>
        {events.length ? (
          events.map((event) => (
            <OverviewRow
              key={event.id}
              href="/admin/audit"
              tone={event.outcome === "failure" ? "bad" : undefined}
              title={auditActionLabel(event.action)}
              detail={[actorText(event), auditTargetLabel(event.targetType)].join(" · ")}
              trailing={formatShortDate(event.createdAt)}
            />
          ))
        ) : (
          <OverviewNote>最近沒有需要注意的活動。</OverviewNote>
        )}
      </SectionState>
    </OverviewSection>
  );
}

/** A read's count: "…" while it loads, "—" when it failed (never a stale or guessed number). */
function count<T>(
  read: { status: "loading" | "error" | "ready"; value?: T },
  length: (value: T) => number = (value) => (value as unknown as unknown[]).length,
): number | "—" | undefined {
  if (read.status === "ready") return length(read.value as T);
  return read.status === "error" ? "—" : undefined;
}

/** 資源: how many of each the lab keeps; each row opens its list. */
function Resources({
  loading,
  apps,
  routes,
  mailboxes,
  nas,
}: {
  loading: boolean;
  apps: number | "—" | undefined;
  routes: number | "—" | undefined;
  mailboxes: number | "—" | undefined;
  nas: { configured: boolean; items: readonly unknown[] } | "—" | undefined;
}) {
  const label = (value: number | "—" | undefined) =>
    value === undefined ? "…" : value === "—" ? "—" : `${value} 個`;
  return (
    <OverviewSection title="資源" className="h-full [&>ul]:h-full">
      <SectionState status={loading && apps === undefined ? "loading" : "ready"} error="" rows={4}>
        <OverviewRow href="/admin/apps" title="應用目錄" trailing={label(apps)} />
        <OverviewRow href="/admin/apps?kind=route" title="自架服務" trailing={label(routes)} />
        <OverviewRow href="/admin/mailboxes" title="信箱" trailing={label(mailboxes)} />
        <OverviewRow
          href="/admin/nas"
          title="NAS 帳號"
          trailing={
            nas === "—"
              ? "—"
              : nas === undefined
                ? "…"
                : nas.configured
                  ? label(nas.items.length)
                  : "未設定"
          }
        />
      </SectionState>
    </OverviewSection>
  );
}
