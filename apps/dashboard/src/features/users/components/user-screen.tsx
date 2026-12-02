import { Activity, Inbox, KeyRound, LayoutList, ShieldCheck } from "lucide-react";
import { HardDrive, Send, UserX } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { sendUserInvitation } from "@/api/client";
import type { AdminUser } from "@/api/contract";
import type { Crumb } from "@/components/breadcrumbs";
import { InitialAvatar } from "@/components/initial-avatar";
import { DataState, EmptyState, PageHeader } from "@/components/page-layout";
import { SectionLayout, withIcons } from "@/components/section-layout";
import { ResourceRow, Rows } from "@/components/rows";
import { StatusBadge } from "@/components/status-badge";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { UsernameEditor } from "@/features/account/components/username-editor";
import { nasStatus, getNasOverview } from "@/features/nas/client";
import { nasTone } from "@/features/nas/admin-model";
import { AuditActivity } from "@/features/operations/audit/activity";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import {
  sectionTab,
  userSectionLabel,
  userTabLabel,
  userTabs,
  viewPath,
  type UserSection,
  type UserTab,
  type View,
} from "../lib/views";
import { SectionTitle } from "./section-title";
import { UserEmailSection } from "./user-email";
import { UserMailboxesTab } from "./user-mailboxes";
import {
  statusLabel,
  statusTone,
  UserChangeForm,
  UserOverviewTab,
  UserSecurityTab,
  useUser,
} from "./user-views";

export type UserNav = {
  go: (view: View) => void;
  replace: (view: View) => void;
  back: (parent: View) => void;
  crumbs: (levels: Crumb[]) => Crumb[];
};

/**
 * /admin/users/u/<id>/…: the account's header and tabs stay mounted while a tab's content, or
 * a change under it, replaces what is below them.
 */
export function UserScreen({
  id,
  tab: asked,
  section,
  currentUserId,
  nav,
  onChanged,
  onMeChanged,
}: {
  id: string;
  tab: UserTab;
  section?: UserSection;
  currentUserId: string;
  nav: UserNav;
  onChanged: () => void;
  onMeChanged: () => Promise<void>;
}) {
  const [resource, reload] = useUser(id);
  const tab = section ? sectionTab(section) : asked;
  const user = resource.status === "ready" ? resource.value : null;
  const at = (value: UserTab): View => ({ name: "user", id, tab: value });
  const name = user?.displayName ?? "成員";
  const crumbs = nav.crumbs([
    { label: name, href: viewPath(at("overview")), onNavigate: () => nav.back(at("overview")) },
    ...(section && tab !== "overview"
      ? [{ label: userTabLabel[tab], href: viewPath(at(tab)), onNavigate: () => nav.back(at(tab)) }]
      : []),
    ...(section
      ? [{ label: userSectionLabel[section], href: "" }]
      : tab !== "overview"
        ? [{ label: userTabLabel[tab], href: "" }]
        : []),
  ]);

  if (!user)
    return (
      <>
        <PageHeader breadcrumbs={crumbs} title={name} />
        {resource.status === "error" ? (
          resource.httpStatus === 404 ? (
            <EmptyState
              icon={<UserX />}
              title="找不到這個帳號"
              description="它可能已被移除，或網址不完整。"
              action={
                <Button
                  variant="outline"
                  className="rounded-full"
                  onClick={() => nav.replace({ name: "list" })}
                >
                  回到成員
                </Button>
              }
            />
          ) : (
            <DataState status="error" message={resource.message} onRetry={reload} />
          )
        ) : (
          <DataState status="loading" onRetry={reload} />
        )}
      </>
    );

  const changed = () => {
    reload();
    onChanged();
  };
  const toTab = () => nav.back(at(tab));
  let content;
  if (section === "username")
    content = (
      <>
        <SectionTitle
          title="使用者名稱"
          info="變更後使用新名稱登入；帳號 ID、SSO 關聯與現有登入保持不變。"
        />
        <UsernameEditor
          key={user.username}
          username={user.username}
          userId={user.id}
          onChanged={async () => {
            if (user.id === currentUserId) await onMeChanged();
            changed();
            toTab();
          }}
        />
      </>
    );
  else if (section === "email") content = <UserEmailSection user={user} />;
  else if (section)
    content = (
      <UserChangeForm
        key={`${user.id}:${section}`}
        user={user}
        change={section}
        currentUserId={currentUserId}
        onDone={toTab}
        onChanged={changed}
      />
    );
  else if (tab === "roles")
    content = (
      <UserChangeForm
        key={`${user.id}:roles:${user.roles.join(",")}`}
        user={user}
        change="roles"
        currentUserId={currentUserId}
        onDone={() => undefined}
        onChanged={changed}
      />
    );
  else if (tab === "security")
    content = <UserSecurityTab user={user} currentUserId={currentUserId} go={nav.go} />;
  else if (tab === "mailboxes") content = <UserMailboxesTab user={user} />;
  else if (tab === "nas")
    content = (
      <>
        <UserNasAccount user={user} />
        <UserChangeForm
          key={`${user.id}:nas:${user.nasTier ?? "NONE"}`}
          user={user}
          change="nas"
          currentUserId={currentUserId}
          onDone={() => undefined}
          onChanged={changed}
        />
      </>
    );
  else if (tab === "activity")
    content = (
      <>
        <SectionTitle title="活動" description="此人做的操作，以及別人對這個帳號做的變更。" />
        <AuditActivity
          filters={{ subject: user.id }}
          link={{ subject: user.id }}
          selfId={user.id}
        />
      </>
    );
  else content = <UserOverviewTab user={user} go={nav.go} />;

  return (
    <>
      <SectionLayout
        label={`${user.displayName} 的頁面`}
        value={tab}
        onSelect={(value) => nav.replace(at(value))}
        pages={withIcons(
          userTabs.map((value) => ({
            value,
            label: userTabLabel[value],
            href: viewPath(at(value)),
          })),
          {
            overview: LayoutList,
            roles: ShieldCheck,
            security: KeyRound,
            mailboxes: Inbox,
            nas: HardDrive,
            activity: Activity,
          },
          LayoutList,
        )}
        title={user.displayName}
        crumbs={tab === "overview" ? crumbs : crumbs.slice(0, -1)}
        root="overview"
        phoneRoot="list+content"
        header={
          <PageHeader
            breadcrumbs={crumbs}
            title={
              <span className="inline-flex items-center gap-3">
                <InitialAvatar name={user.displayName} className="size-9 text-sm" />
                {user.displayName}
              </span>
            }
            status={<StatusBadge label={statusLabel[user.status]} tone={statusTone[user.status]} />}
            description={`@${user.username} · ${user.email}`}
            resourceId={{ value: user.id, label: "帳號 ID" }}
            refreshing={resource.status === "ready" && resource.refreshing}
            actions={user.status === "PENDING" ? <ResendInvitation user={user} /> : undefined}
            className="lg:mb-6"
          />
        }
      >
        {" "}
        {content}
      </SectionLayout>
    </>
  );
}

function ResendInvitation({ user }: { user: AdminUser }) {
  const [sending, setSending] = useState(false);
  async function invite() {
    setSending(true);
    try {
      await sendUserInvitation(user.id);
      toast.success("寄信服務已接受啟用通知，請收件人檢查信箱");
    } catch (failure) {
      toast.error(errorMessage(failure, "啟用通知未能寄出。請確認 Email 地址，稍後再重寄。"));
    } finally {
      setSending(false);
    }
  }
  return (
    <Button
      variant="outline"
      className="h-10 rounded-full"
      disabled={sending}
      onClick={() => void invite()}
    >
      <Send aria-hidden />
      {sending ? "寄送中…" : "重寄啟用通知"}
    </Button>
  );
}

/** The NAS account Portal made for this person, if any, and a way to its page. */
function UserNasAccount({ user }: { user: AdminUser }) {
  const [overview] = useResource(getNasOverview, ["nas", "admin"], true, true);
  if (overview.status !== "ready") return null;
  const account = overview.value.items.find((item) => item.userId === user.id);
  if (!account) return null;
  const href = `/admin/nas/${account.userId}`;
  return (
    <div className="mb-8">
      <h2 className="mb-2 px-1 text-[13px] font-medium text-muted-foreground">NAS 帳號</h2>
      <Rows label="NAS 帳號">
        <ResourceRow
          href={href}
          leading={
            <span className="grid size-10 place-items-center rounded-2xl bg-muted">
              <HardDrive className="size-5 text-foreground/80" aria-hidden />
            </span>
          }
          title={account.username}
          trailing={<StatusText label={nasStatus[account.status]} tone={nasTone[account.status]} />}
          meta={account.tier === "ADMIN" ? "NAS 管理員" : "NAS 一般成員"}
        />
      </Rows>
    </div>
  );
}
