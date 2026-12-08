import {
  Activity,
  Bot,
  ClipboardList,
  Globe,
  HardDrive,
  Inbox,
  Network,
  RefreshCcw,
  ShieldCheck,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { useCallback, useState } from "react";
import type { RoutePath } from "@/app/routes";
import { ActionRow, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton, RowSkeleton, rowSkeletonShapes } from "@ncku-hsulab/ui/skeleton";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { NetworksPage } from "@/features/app-routes/components/networks-view";
import { loadAppRoutes } from "@/features/app-routes/client";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import { useResource } from "@/hooks/use-resource";
import { backupAge, backupScheduleLabel, loadBackups, loadServiceStatus } from "../client";
import {
  loadPersonalPrefixOverview,
  releaseReservedPrefix,
} from "@/features/account/personal-prefix/client";
import { RolesList, RoleView } from "../roles/roles-view";
import { SignInProtectionView } from "../sign-in-protection/sign-in-protection-view";

const crumbs = [
  { label: "管理主控台", href: "/admin" },
  { label: "系統設定", href: "/admin/system" },
];
/** A working component says nothing (DESIGN.md §6, level 0); the others say what is wrong. */
const dependencyState = {
  operational: null,
  unavailable: ["無法連線", "bad"],
  disabled: ["未啟用", "quiet"],
} as const;

type Place = { href: string; icon: LucideIcon; title: string };
const settings: Place[] = [
  {
    href: "/admin/system/networks",
    icon: Network,
    title: "網段",
  },
  {
    href: "/admin/system/roles",
    icon: UsersRound,
    title: "角色",
  },
  { href: "/admin/system/sign-in", icon: ShieldCheck, title: "登入防護" },
  { href: "/admin/mailboxes", icon: Inbox, title: "信箱管理" },
  {
    href: "/admin/nas",
    icon: HardDrive,
    title: "NAS 帳號",
  },
  {
    href: "/admin/sync",
    icon: RefreshCcw,
    title: "同步中心",
  },
  { href: "/admin/tokens", icon: Bot, title: "權杖" },
];
const records: Place[] = [
  { href: "/admin/audit", icon: ClipboardList, title: "稽核紀錄" },
  { href: "/status", icon: Activity, title: "服務狀態" },
];

/**
 * 系統設定: Portal's own parts (database, storage, mail), the backups, and where the lab-wide
 * settings live. Short enough for one page; each setting stays on the page that owns it.
 */
type SystemView = "overview" | "networks" | "sign-in" | "roles" | `role:${string}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const parseView = (pathname: string): SystemView => {
  if (pathname.startsWith("/admin/system/networks")) return "networks";
  if (pathname.startsWith("/admin/system/sign-in")) return "sign-in";
  const role = /^\/admin\/system\/roles\/([^/]+)/.exec(pathname)?.[1];
  if (role && UUID.test(role)) return `role:${role}`;
  if (pathname.startsWith("/admin/system/roles")) return "roles";
  return "overview";
};
const viewPath = (view: SystemView) =>
  view === "networks"
    ? "/admin/system/networks"
    : view === "sign-in"
      ? "/admin/system/sign-in"
      : view === "roles"
        ? "/admin/system/roles"
        : view.startsWith("role:")
          ? `/admin/system/roles/${view.slice(5)}`
          : "/admin/system";
const depthOf = (view: SystemView) => (view === "overview" ? 0 : view.startsWith("role:") ? 2 : 1);

export function SystemPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const { view, go, back, replace } = useNestedPages(parseView, viewPath);
  const place = (item: Place) => (
    <NavigationRow
      key={item.href}
      icon={item.icon}
      title={item.title}
      href={item.href}
      onNavigate={() =>
        item.href === "/admin/system/networks"
          ? go("networks")
          : item.href === "/admin/system/sign-in"
            ? go("sign-in")
            : item.href === "/admin/system/roles"
              ? go("roles")
              : goTo(item.href as RoutePath)
      }
    />
  );
  return (
    <ViewTransition viewKey={view} depth={depthOf(view)}>
      {view === "networks" ? (
        <Networks back={() => back("overview")} />
      ) : view === "sign-in" ? (
        <SignIn back={() => back("overview")} />
      ) : view === "roles" ? (
        <Roles back={() => back("overview")} open={(id) => go(`role:${id}`)} />
      ) : view.startsWith("role:") ? (
        <Role
          id={view.slice(5)}
          toOverview={() => back("overview")}
          toRoles={() => back("roles")}
          replaceWithRoles={() => replace("roles")}
        />
      ) : (
        overview()
      )}
    </ViewTransition>
  );

  function overview() {
    return (
      <>
        <PageHeader
          phoneTitle="bar"
          breadcrumbs={crumbs}
          title="系統設定"
          info="Portal 本身的元件與備份，以及各項實驗室設定的位置。"
        />
        <Dependencies />
        <MemberAddresses />
        <Backups />
        <Section caption="設定">{settings.map(place)}</Section>
        <Section caption="紀錄">{records.map(place)}</Section>
      </>
    );
  }
}

/**
 * 網段 (moved here from 應用路由, 2026-12-04): the private networks 直接連線 may forward into.
 * A system setting: members only see its effect when they create a 自架服務.
 */
function Networks({ back }: { back: () => void }) {
  const [routes, reload] = useResource(loadAppRoutes, ["admin", "app-routes"], true, true);
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={[
          ...crumbs.slice(0, 1),
          { ...crumbs[1]!, onNavigate: back },
          { label: "網段", href: "/admin/system/networks" },
        ]}
        title="網段"
        info="自架服務用「直接連線」時，只能連到這些網段裡的位址。"
      />
      {routes.status === "ready" ? (
        <NetworksPage data={routes.value} reload={reload} />
      ) : (
        <PageState
          status={routes.status}
          message={routes.status === "error" ? routes.message : undefined}
          onRetry={reload}
          skeleton={<ListSkeleton variant="navigation" rows={3} />}
        />
      )}
    </>
  );
}

/** 登入防護: blocks, trusted networks and the limits behind sign-in. */
function SignIn({ back }: { back: () => void }) {
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={[
          ...crumbs.slice(0, 1),
          { ...crumbs[1]!, onNavigate: back },
          { label: "登入防護", href: "/admin/system/sign-in" },
        ]}
        title="登入防護"
        info="擋下自動化的登入嘗試。封鎖會自動到期，實驗室與校園網路不受影響。"
      />
      <SignInProtectionView />
    </>
  );
}

/** 角色: team roles (and the fixed system roles, read only). */
function Roles({ back, open }: { back: () => void; open: (id: string) => void }) {
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={[
          ...crumbs.slice(0, 1),
          { ...crumbs[1]!, onNavigate: back },
          { label: "角色", href: "/admin/system/roles" },
        ]}
        title="角色"
        info="團隊角色可以當應用的負責人，也能限制誰可以登入自架服務。"
      />
      <RolesList open={open} />
    </>
  );
}

function Role({
  id,
  toOverview,
  toRoles,
  replaceWithRoles,
}: {
  id: string;
  toOverview: () => void;
  toRoles: () => void;
  replaceWithRoles: () => void;
}) {
  const [title, setTitle] = useState("角色");
  const onTitle = useCallback((name: string) => setTitle(name), []);
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={[
          ...crumbs.slice(0, 1),
          { ...crumbs[1]!, onNavigate: toOverview },
          { label: "角色", href: "/admin/system/roles", onNavigate: toRoles },
          { label: title, href: `/admin/system/roles/${id}` },
        ]}
        title={title}
      />
      <RoleView id={id} onTitle={onTitle} onDeleted={replaceWithRoles} />
    </>
  );
}

/**
 * Portal's own database, storage and mail, checked directly. All working: one quiet line, since
 * rows with nothing beside them read as broken. Otherwise only the ones in trouble, each saying what.
 */
function Dependencies() {
  const [resource, reload] = useResource(loadServiceStatus, ["admin", "status"], true);
  const services = resource.status === "ready" ? resource.value.services : [];
  const troubled = services.filter((service) => dependencyState[service.status]);
  return (
    <Section caption="Portal 元件">
      <PageState
        status={resource.status}
        message="暫時無法檢查元件。"
        onRetry={reload}
        skeleton={<GroupSkeleton rows={1} />}
      >
        {resource.status === "ready" &&
          (troubled.length === 0 ? (
            <ValueRow
              label="資料庫、圖示儲存與郵件"
              trailing={<StatusText label="正常" tone="quiet" />}
            />
          ) : (
            troubled.map((service) => {
              const [label, tone] = dependencyState[service.status]!;
              return (
                <ValueRow
                  key={service.key}
                  label={service.label}
                  trailing={<StatusText label={label} tone={tone} />}
                />
              );
            })
          ))}
      </PageState>
    </Section>
  );
}

/**
 * 個人網址 DNS: quiet when every member's wildcard is in place. Without a Cloudflare token (or
 * with failures) it says what that means for WAN and internal addresses; the detail sits behind ⓘ.
 */
function MemberAddresses() {
  const [resource, reload] = useResource(
    loadPersonalPrefixOverview,
    ["admin", "personal-prefixes"],
    true,
  );
  const [releasing, setReleasing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const overview = resource.status === "ready" ? resource.value : null;
  const broken = overview ? overview.counts.error > 0 : false;
  const unset = overview ? !overview.dnsConfigured : false;
  async function release() {
    if (!releasing || busy) return;
    setBusy(true);
    try {
      await releaseReservedPrefix(releasing);
      toast.success(`已釋出 ${releasing}`);
      setReleasing(null);
      reload();
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法釋出這個名稱。"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <Section
        caption="個人網址"
        info="每位成員的 *.<名稱>.apps.hsulab.net 與 *.<名稱>.int.hsulab.net 由 Cloudflare DNS 自動建立。未設定或失敗時，WAN 網址改用逐站憑證，內部網址可能無法簽發；設定方式見部署文件。"
      >
        <PageState
          status={resource.status}
          message="暫時無法檢查個人網址。"
          onRetry={reload}
          skeleton={<GroupSkeleton rows={1} />}
        >
          {overview && (
            <ValueRow
              label={
                unset
                  ? "成員網址的 DNS 未設定：WAN 改用逐站憑證，內部網址可能無法簽發"
                  : "成員網址的 DNS"
              }
              trailing={
                unset ? (
                  <StatusText label="未設定" tone="warn" />
                ) : broken ? (
                  <StatusText label={`${overview.counts.error} 個失敗`} tone="bad" />
                ) : (
                  <StatusText label="正常" tone="quiet" />
                )
              }
            />
          )}
        </PageState>
      </Section>
      {overview && overview.reserved.length > 0 && (
        <Section
          caption="已保留的名稱"
          info="成員被刪除後，其個人網址保留給系統，別人無法取得。釋出後，任何人都能取得這個名稱。"
        >
          {overview.reserved.map((item) => (
            <ActionRow
              key={item.prefix}
              icon={Globe}
              label={`釋出 ${item.prefix}`}
              onClick={() => setReleasing(item.prefix)}
            />
          ))}
        </Section>
      )}
      <ConfirmDialog
        open={releasing !== null}
        onOpenChange={(open) => !open && setReleasing(null)}
        busy={busy}
        title={`釋出「${releasing ?? ""}」？`}
        description="釋出後任何人都能取得這個名稱，之後無法還原。"
        confirmLabel="釋出"
        destructive
        onConfirm={() => void release()}
      />
    </>
  );
}

/** Value-row placeholders inside a group whose caption is already on screen. */
function GroupSkeleton({ rows }: { rows: number }) {
  return Array.from({ length: rows }, (_, index) => (
    <RowSkeleton key={index} index={index} {...rowSkeletonShapes.value} />
  ));
}

/** When each backup schedule last succeeded: quiet when on time, red when overdue. */
export function Backups() {
  const [resource, reload] = useResource(loadBackups, ["admin", "status", "backups"], true);
  const message =
    resource.status !== "ready"
      ? null
      : !resource.value.configured
        ? "尚未設定監控，無法顯示備份時間（需要 PROMETHEUS_URL）。"
        : resource.value.schedules.length === 0
          ? "監控中找不到備份排程。"
          : null;
  return (
    <Section caption="備份">
      <PageState
        status={resource.status}
        message="暫時無法讀取備份狀態。"
        onRetry={reload}
        skeleton={<GroupSkeleton rows={3} />}
      >
        {resource.status !== "ready" ? null : message !== null || !resource.value.configured ? (
          <ValueRow label={message} disabled />
        ) : (
          resource.value.schedules.map((schedule) => {
            const age = backupAge(schedule);
            return (
              <ValueRow
                key={schedule.name}
                label={backupScheduleLabel(schedule.name)}
                trailing={
                  <StatusText label={`上次成功 ${age.text}`} tone={age.overdue ? "bad" : "quiet"} />
                }
              />
            );
          })
        )}
      </PageState>
    </Section>
  );
}
