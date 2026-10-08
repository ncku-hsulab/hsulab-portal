import { Activity, Bot, ClipboardList, Gauge, Server } from "lucide-react";
import type { RoutePath } from "@/app/routes";
import { DrillList } from "@/components/drill-list";
import { PageHeader } from "@/components/page-layout";

/** Less frequent administration, one level down: sync, infrastructure, health and audit. */
export function SystemPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const open = (href: string) => goTo(href as RoutePath);
  return (
    <>
      <PageHeader title="系統" />
      <h2 className="mb-2 px-1 text-[13px] font-medium text-muted-foreground">紀錄</h2>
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
        ]}
      />
      <h2 className="mt-7 mb-2 px-1 text-[13px] font-medium text-muted-foreground">維運</h2>
      <DrillList
        label="維運"
        onOpen={open}
        items={[
          {
            href: "/admin/nas",
            icon: Server,
            title: "NAS 帳號管理",
            summary: "管理員／成員群組與 NAS 存取權限",
          },
          {
            href: "/admin/tokens",
            icon: Bot,
            title: "存取權杖",
            summary: "所有人的權杖、服務權杖與限流",
          },
          {
            href: "/admin/sync",
            icon: Activity,
            title: "同步中心",
            summary: "與 GitHub、Cloudflare 等服務的同步工作",
          },
          {
            href: "/admin/status",
            icon: Gauge,
            title: "服務狀態",
            summary: "資料庫、私有儲存與郵件服務的即時狀態",
          },
          {
            href: "/admin/infra",
            icon: Server,
            title: "基礎設施",
            summary: "網域、Tunnel 與本地代理",
          },
        ]}
      />
    </>
  );
}
