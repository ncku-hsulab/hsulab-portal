import { GitBranch, MessageCircle, Shield } from "lucide-react";
import type { Me } from "@/api/contract";
import { InitialAvatar } from "@/components/initial-avatar";
import { Card, NotConnected, PageHeader } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";

const statusLabels: Record<Me["status"], string> = {
  ACTIVE: "啟用",
  PENDING: "待啟用",
  DISABLED: "停用",
};

/** Who the signed-in person is: profile, identifiers and platform roles. */
export function AccountPage({ me }: { me: Me }) {
  return (
    <>
      <PageHeader
        title="我的帳號"
        description="單一入口的帳號資料；各應用的資料權限由該應用管理。"
      />
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card className="overflow-hidden">
          <div className="relative flex items-center gap-4 bg-primary p-6 text-primary-foreground sm:p-7">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-[0.08] [background-image:linear-gradient(currentColor_1px,transparent_1px),linear-gradient(90deg,currentColor_1px,transparent_1px)] [background-size:24px_24px] [mask-image:linear-gradient(100deg,transparent_35%,#000)]"
            />
            <InitialAvatar
              name={me.displayName}
              className="relative size-16 bg-primary-foreground text-2xl text-primary"
            />
            <div className="relative min-w-0">
              <h2 className="truncate text-xl font-semibold">{me.displayName}</h2>
              <p className="truncate text-sm text-primary-foreground/70">@{me.username}</p>
            </div>
          </div>
          <dl className="divide-y divide-border px-6 text-sm sm:px-7">
            <div className="flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-muted-foreground">電子郵件</dt>
              <dd className="break-all">{me.email}</dd>
            </div>
            <div className="flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-muted-foreground">帳號狀態</dt>
              <dd>
                <StatusBadge
                  label={statusLabels[me.status]}
                  tone={me.status === "ACTIVE" ? "good" : "warn"}
                />
              </dd>
            </div>
            <div className="flex flex-col gap-1 py-4 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-muted-foreground">帳號 ID</dt>
              <dd className="font-mono text-xs break-all text-muted-foreground">{me.id}</dd>
            </div>
          </dl>
        </Card>
        <Card className="p-6 sm:p-7">
          <span className="grid size-10 place-items-center rounded-full bg-accent text-accent-foreground">
            <Shield className="size-[18px]" aria-hidden />
          </span>
          <h2 className="mt-4 text-lg font-semibold">平台角色</h2>
          <p className="mt-1.5 text-sm leading-6 text-muted-foreground">
            角色由入口平台管理。各應用內的資料權限依該應用設定。
          </p>
          <div className="mt-5 flex flex-wrap gap-2">
            {me.roles.length ? (
              me.roles.map((role) => (
                <span
                  key={role}
                  className="rounded-full border border-border bg-background px-3 py-1 font-mono text-xs"
                >
                  {role}
                </span>
              ))
            ) : (
              <span className="text-sm text-muted-foreground">未提供角色資訊</span>
            )}
          </div>
        </Card>
      </div>
      <section aria-labelledby="linked-accounts" className="mt-8">
        <h2 id="linked-accounts" className="mb-3 text-sm font-semibold">
          帳號連結
        </h2>
        <div className="grid gap-3 sm:grid-cols-2">
          {[
            { name: "GitHub", icon: GitBranch },
            { name: "Discord", icon: MessageCircle },
          ].map(({ name, icon: Icon }) => (
            <div
              key={name}
              className="flex items-center gap-3 rounded-2xl border border-dashed border-border bg-card/60 p-4"
            >
              <span className="grid size-10 place-items-center rounded-full bg-muted text-muted-foreground">
                <Icon className="size-[18px]" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{name}</span>
                <span className="block text-xs text-muted-foreground">尚未開放綁定</span>
              </span>
            </div>
          ))}
        </div>
        <div className="mt-3">
          <NotConnected
            title="帳號連結尚未開放"
            description="GitHub、Discord 綁定與電子郵件變更目前不可用。"
          />
        </div>
      </section>
    </>
  );
}
