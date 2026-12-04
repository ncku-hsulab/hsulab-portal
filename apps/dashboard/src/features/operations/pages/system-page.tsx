import {
  Activity,
  Bot,
  ClipboardList,
  HardDrive,
  Inbox,
  RefreshCcw,
  type LucideIcon,
} from "lucide-react";
import type { RoutePath } from "@/app/routes";
import { NavigationRow, Section, ValueRow } from "@/components/list";
import { PageHeader } from "@/components/page-layout";
import { StatusText } from "@/components/status-text";
import { useResource } from "@/hooks/use-resource";
import { backupAge, backupScheduleLabel, loadBackups, loadServiceStatus } from "../client";

const crumbs = [
  { label: "管理主控台", href: "/admin" },
  { label: "系統設定", href: "/admin/system" },
];
const dependencyState = {
  operational: ["正常", "good"],
  unavailable: ["無法連線", "bad"],
  disabled: ["未啟用", "quiet"],
} as const;

type Place = { href: string; icon: LucideIcon; title: string; summary: string };
const settings: Place[] = [
  { href: "/admin/mailboxes", icon: Inbox, title: "信箱管理", summary: "收件地址、隔離匣與誰能讀" },
  {
    href: "/admin/nas",
    icon: HardDrive,
    title: "NAS 帳號",
    summary: "NAS 連線、單一登入與群組對應",
  },
  {
    href: "/admin/sync",
    icon: RefreshCcw,
    title: "同步中心",
    summary: "GitHub 與 Cloudflare 的同步",
  },
  { href: "/admin/tokens", icon: Bot, title: "存取權杖", summary: "所有人的權杖、服務權杖與限流" },
];
const records: Place[] = [
  { href: "/admin/audit", icon: ClipboardList, title: "稽核紀錄", summary: "登入與管理操作的紀錄" },
  { href: "/status", icon: Activity, title: "服務狀態", summary: "可用率與中斷紀錄" },
];

/**
 * 系統設定: Portal's own parts (database, storage, mail), the backups, and where the lab-wide
 * settings live. Short enough for one page; each setting stays on the page that owns it.
 */
export function SystemPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const place = (item: Place) => (
    <NavigationRow
      key={item.href}
      icon={item.icon}
      title={item.title}
      value={item.summary}
      href={item.href}
      onNavigate={() => goTo(item.href as RoutePath)}
    />
  );
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title="系統設定"
        info="Portal 本身的元件與備份，以及各項實驗室設定的位置。"
      />
      <Dependencies />
      <Backups />
      <Section caption="設定">{settings.map(place)}</Section>
      <Section caption="紀錄">{records.map(place)}</Section>
    </>
  );
}

/** Portal's own database, storage and mail, checked directly. */
function Dependencies() {
  const [resource] = useResource(loadServiceStatus, ["admin", "status"], true);
  return (
    <Section caption="Portal 元件">
      {resource.status !== "ready" ? (
        <ValueRow
          label={resource.status === "error" ? "暫時無法檢查元件。" : "正在檢查…"}
          disabled
        />
      ) : (
        resource.value.services.map((service) => {
          const [label, tone] = dependencyState[service.status];
          return (
            <ValueRow
              key={service.key}
              label={service.label}
              trailing={<StatusText label={label} tone={tone} />}
            />
          );
        })
      )}
    </Section>
  );
}

/** When each backup schedule last succeeded; overdue ones in red. */
export function Backups() {
  const [resource] = useResource(loadBackups, ["admin", "status", "backups"], true);
  const message =
    resource.status !== "ready"
      ? resource.status === "error"
        ? "暫時無法讀取備份狀態。"
        : "正在讀取…"
      : !resource.value.configured
        ? "尚未設定監控，無法顯示備份時間（需要 PROMETHEUS_URL）。"
        : resource.value.schedules.length === 0
          ? "監控中找不到備份排程。"
          : null;
  return (
    <Section caption="備份">
      {message !== null || resource.status !== "ready" || !resource.value.configured ? (
        <ValueRow label={message} disabled />
      ) : (
        resource.value.schedules.map((schedule) => {
          const age = backupAge(schedule);
          return (
            <ValueRow
              key={schedule.name}
              label={backupScheduleLabel(schedule.name)}
              trailing={
                <StatusText label={`上次成功 ${age.text}`} tone={age.overdue ? "bad" : "good"} />
              }
            />
          );
        })
      )}
    </Section>
  );
}
