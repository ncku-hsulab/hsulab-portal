import { Activity, Bot, ClipboardList, HardDrive, Inbox, RefreshCcw } from "lucide-react";
import type { RoutePath } from "@/app/routes";
import { DrillList } from "@/components/drill-list";
import { PageHeader } from "@/components/page-layout";
import { StatusText } from "@/components/status-text";
import { Group } from "@/components/settings-page";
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

/**
 * 系統設定: Portal's own parts (database, storage, mail), the backups, and where the lab-wide
 * settings live. Short enough for one page; each setting stays on the page that owns it.
 */
export function SystemPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const open = (href: string) => goTo(href as RoutePath);
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title="系統設定"
        info="Portal 本身的元件與備份，以及各項實驗室設定的位置。"
      />
      <Group title="Portal 元件">
        <Dependencies />
      </Group>
      <Group title="備份">
        <Backups />
      </Group>
      <Group title="設定">
        <DrillList
          label="設定"
          onOpen={open}
          items={[
            {
              href: "/admin/mailboxes",
              icon: Inbox,
              title: "信箱管理",
              summary: "收件地址、隔離匣與誰能讀",
            },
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
            {
              href: "/admin/tokens",
              icon: Bot,
              title: "存取權杖",
              summary: "所有人的權杖、服務權杖與限流",
            },
          ]}
        />
      </Group>
      <Group title="紀錄">
        <DrillList
          label="紀錄"
          onOpen={open}
          items={[
            {
              href: "/admin/audit",
              icon: ClipboardList,
              title: "稽核紀錄",
              summary: "登入與管理操作的紀錄",
            },
            { href: "/status", icon: Activity, title: "服務狀態", summary: "可用率與中斷紀錄" },
          ]}
        />
      </Group>
    </>
  );
}

const rows = "-mx-4 divide-y divide-border sm:mx-0";
const row = "flex min-h-12 items-center justify-between gap-3 px-4 py-2.5 text-[15px] sm:px-1";

/** Portal's own database, storage and mail, checked directly. */
function Dependencies() {
  const [resource] = useResource(loadServiceStatus, ["admin", "status"], true);
  if (resource.status !== "ready")
    return (
      <p className="px-1 py-3 text-[14px] text-muted-foreground">
        {resource.status === "error" ? "暫時無法檢查元件。" : "正在檢查…"}
      </p>
    );
  return (
    <ul className={rows}>
      {resource.value.services.map((service) => {
        const [label, tone] = dependencyState[service.status];
        return (
          <li key={service.key} className={row}>
            <span>{service.label}</span>
            <StatusText label={label} tone={tone} />
          </li>
        );
      })}
    </ul>
  );
}

/** When each backup schedule last succeeded; overdue ones in red. */
export function Backups() {
  const [resource] = useResource(loadBackups, ["admin", "status", "backups"], true);
  if (resource.status !== "ready")
    return (
      <p className="px-1 py-3 text-[14px] text-muted-foreground">
        {resource.status === "error" ? "暫時無法讀取備份狀態。" : "正在讀取…"}
      </p>
    );
  if (!resource.value.configured || resource.value.schedules.length === 0)
    return (
      <p className="px-1 py-3 text-[14px] text-pretty text-muted-foreground">
        {resource.value.configured
          ? "監控中找不到備份排程。"
          : "尚未設定監控，無法顯示備份時間（需要 PROMETHEUS_URL）。"}
      </p>
    );
  return (
    <ul className={rows}>
      {resource.value.schedules.map((schedule) => {
        const age = backupAge(schedule);
        return (
          <li key={schedule.name} className={row}>
            <span>{backupScheduleLabel(schedule.name)}</span>
            <StatusText label={`上次成功 ${age.text}`} tone={age.overdue ? "bad" : "good"} />
          </li>
        );
      })}
    </ul>
  );
}
