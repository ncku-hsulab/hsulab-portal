import type { Me } from "@/api/contract";
import { InitialAvatar } from "@/components/initial-avatar";
import { Card, NotConnected, PageHeader } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";

const statusLabels: Record<Me["status"], string> = {
  ACTIVE: "啟用",
  PENDING: "待啟用",
  DISABLED: "停用",
};

/** The signed-in person's account: profile, identifiers and platform roles. */
export function AccountPage({ me }: { me: Me }) {
  return (
    <>
      <PageHeader title="我的帳號" />
      <Card>
        <div className="flex items-center gap-3.5 border-b border-border p-5">
          <InitialAvatar name={me.displayName} className="size-12 text-base" />
          <div className="min-w-0">
            <h2 className="truncate font-semibold">{me.displayName}</h2>
            <p className="truncate text-sm text-muted-foreground">@{me.username}</p>
          </div>
        </div>
        <dl className="divide-y divide-border px-5 text-sm">
          <div className="flex flex-col gap-1 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-muted-foreground">電子郵件</dt>
            <dd className="break-all">{me.email}</dd>
          </div>
          <div className="flex flex-col gap-1 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-muted-foreground">狀態</dt>
            <dd>
              <StatusBadge
                label={statusLabels[me.status]}
                tone={me.status === "ACTIVE" ? "good" : "warn"}
              />
            </dd>
          </div>
          <div className="flex flex-col gap-1 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-muted-foreground">平台角色</dt>
            <dd className="font-mono text-[13px]">
              {me.roles.length ? me.roles.join(", ") : "未提供角色資訊"}
            </dd>
          </div>
          <div className="flex flex-col gap-1 py-3.5 sm:flex-row sm:items-center sm:justify-between">
            <dt className="text-muted-foreground">帳號 ID</dt>
            <dd className="font-mono text-xs break-all text-muted-foreground">{me.id}</dd>
          </div>
        </dl>
      </Card>
      <p className="mt-3 text-[13px] text-muted-foreground">
        角色由入口平台管理；各應用內的資料權限依該應用設定。
      </p>
      <div className="mt-8">
        <NotConnected
          title="帳號連結尚未開放"
          description="GitHub、Discord 綁定與電子郵件變更目前不可用。"
        />
      </div>
    </>
  );
}
