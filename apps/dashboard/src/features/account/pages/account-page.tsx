import { Bell, Mail, Shield, Server, UserRound } from "lucide-react";
import { useRef, useState } from "react";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { DrillList } from "@/components/drill-list";
import { InitialAvatar } from "@/components/initial-avatar";
import { PageHeader } from "@/components/page-layout";
import { rowsClass } from "@/components/rows";
import { cn } from "@/lib/utils";
import { StatusBadge } from "@/components/status-badge";
import { roleText } from "@/lib/roles";
import { UsernameEditor } from "../components/username-editor";
import { EmailEditor } from "../email/email-editor";

const statusLabels: Record<Me["status"], string> = {
  ACTIVE: "啟用",
  PENDING: "待啟用",
  DISABLED: "停用",
};

/** The signed-in person's account: profile, identifiers and platform roles. */
export function AccountPage({
  me,
  goTo,
  onMeChanged,
}: {
  me: Me;
  goTo: (path: RoutePath) => void;
  onMeChanged: () => Promise<void>;
}) {
  const [editing, setEditing] = useState<"username" | "email" | null>(null);
  const settings = useRef<HTMLDivElement>(null);
  function closeEditor() {
    const href = `#${editing}`;
    setEditing(null);
    setTimeout(
      () => settings.current?.querySelector<HTMLAnchorElement>(`a[href="${href}"]`)?.focus(),
      0,
    );
  }
  return (
    <>
      <PageHeader title="我的帳號" />
      <section aria-label="帳號資料">
        <div className="flex items-center gap-3.5 pb-4">
          <InitialAvatar name={me.displayName} className="size-12 text-base" />
          <div className="min-w-0">
            <h2 className="truncate font-semibold">{me.displayName}</h2>
            <p className="truncate text-sm text-muted-foreground">@{me.username}</p>
          </div>
        </div>
        <dl className={cn(rowsClass, "border-t border-border text-sm")}>
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <dt className="shrink-0 whitespace-nowrap text-muted-foreground">電子郵件</dt>
            <dd className="min-w-0 truncate text-right">{me.email}</dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <dt className="shrink-0 whitespace-nowrap text-muted-foreground">狀態</dt>
            <dd>
              <StatusBadge
                label={statusLabels[me.status]}
                tone={me.status === "ACTIVE" ? "good" : "warn"}
              />
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <dt className="shrink-0 whitespace-nowrap text-muted-foreground">平台角色</dt>
            <dd className="min-w-0 text-right text-[13px]">
              {me.roles.length ? roleText(me.roles) : "未提供角色資訊"}
            </dd>
          </div>
          <div className="flex items-center justify-between gap-4 px-4 py-3.5">
            <dt className="shrink-0 whitespace-nowrap text-muted-foreground">帳號 ID</dt>
            <dd className="min-w-0 truncate text-right font-mono text-xs text-muted-foreground">
              {me.id}
            </dd>
          </div>
        </dl>
      </section>
      <p className="mt-3 text-[13px] text-muted-foreground">
        角色由入口平台管理；各應用內的資料權限依該應用設定。
      </p>
      <div ref={settings} className="mt-8">
        <DrillList
          label="相關設定"
          onOpen={(href) =>
            href === "#username" || href === "#email"
              ? setEditing(href === "#username" ? "username" : "email")
              : goTo(href as RoutePath)
          }
          items={[
            {
              href: "#username",
              icon: UserRound,
              title: "使用者名稱",
              summary: `@${me.username}`,
            },
            {
              href: "#email",
              icon: Mail,
              title: "Email",
              summary: me.email,
            },
            {
              href: "/account/nas",
              icon: Server,
              title: "NAS 帳號",
              summary: "NAS 帳號與 SMB 密碼",
              tour: "account-nas",
            },
            {
              href: "/account/notifications",
              icon: Bell,
              title: "通知",
              summary: "通知方式、勿擾時段與推播裝置",
            },
            {
              href: "/security",
              icon: Shield,
              title: "登入與安全",
              summary: "Passkey、驗證器、連結的帳號與登入裝置",
            },
          ]}
        />
      </div>
      <UsernameEditor
        open={editing === "username"}
        username={me.username}
        onClose={closeEditor}
        onChanged={async () => {
          await onMeChanged();
          closeEditor();
        }}
      />
      <EmailEditor
        open={editing === "email"}
        email={me.email}
        onClose={closeEditor}
        onChanged={onMeChanged}
      />
    </>
  );
}
