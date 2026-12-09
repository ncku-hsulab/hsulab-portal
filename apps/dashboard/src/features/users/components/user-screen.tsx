import { Activity, HardDrive, Inbox, KeyRound, LayoutList, ShieldCheck } from "lucide-react";
import { UsersRound, UserX } from "lucide-react";
import type { ReactNode } from "react";
import { isAutomation, type AdminUser } from "@/api/contract";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { NavigationRow, Section, ValueRow, type RowTone } from "@ncku-hsulab/ui/list";
import { EmptyState, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { useContentSwap } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { SectionLayout, withIcons } from "@ncku-hsulab/ui/section-layout";
import { Chip } from "@ncku-hsulab/ui/resource-list";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import type { StatusTone } from "@ncku-hsulab/ui/status-text";
import { Button } from "@ncku-hsulab/ui/button";
import { UsernameEditor } from "@/features/account/components/username-editor";
import { nasStatus, getNasOverview } from "@/features/nas/client";
import { nasTone } from "@/features/nas/admin-model";
import { AuditActivity } from "@/features/operations/audit/activity";
import { useResource } from "@/hooks/use-resource";
import { roleText } from "@/lib/roles";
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
import { AutomationOverview } from "./automation-account";
import { DeleteUser } from "./delete-user";
import { UserEmailSection } from "./user-email";
import { UserPrefixSection } from "./user-prefix";
import { UserMailboxesTab } from "./user-mailboxes";
import {
  nasLabel,
  passkeySummary,
  statusLabel,
  statusTone,
  UserChangeForm,
  UserOverviewTab,
  UserSecurityTab,
  useUser,
  useUserSecurity,
} from "./user-views";

const rowTone: Record<StatusTone, RowTone> = {
  good: "default",
  pending: "default",
  warn: "warn",
  bad: "bad",
  quiet: "muted",
};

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
  const [securityState] = useUserSecurity(id);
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

  // The loading frame and the ready layout are different components: the shared timing holds a
  // placeholder that appeared its minimum and fades the layout in over it.
  const swap = useContentSwap(resource.status === "loading");
  if (!user || swap.hold)
    return (
      <>
        <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title={name} />
        {resource.status === "error" ? (
          resource.httpStatus === 404 ? (
            <EmptyState
              icon={<UserX />}
              title="找不到這個帳號"
              info="它可能已被移除，或網址不完整。"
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
            <PageState status="error" message={resource.message} onRetry={reload} skeleton={null} />
          )
        ) : (
          <PageState
            status="loading"
            skeleton={<ListSkeleton variant="value" groups={2} rows={3} />}
          />
        )}
      </>
    );

  const changed = () => {
    reload();
    onChanged();
  };
  const toTab = () => nav.back(at(tab));

  // A change is a page of its own, one level below its tab: its title, and its submit on the
  // title's line. The section shows it below the tab (its own screen on phones, in the pane on
  // wider screens).
  let below: ReactNode = null;
  if (section) {
    const header = (submit?: ReactNode) => (
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={crumbs}
        title={userSectionLabel[section]}
        actions={submit}
      />
    );
    if (section === "username")
      below = (
        <>
          {header()}
          <Section
            label="使用者名稱"
            footer="改用新名稱登入；帳號 ID 與 SSO 關聯不變。"
            className="mb-0"
          >
            <ValueRow icon={UsersRound} label="目前" value={`@${user.username}`} />
          </Section>
          <div className="mt-7">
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
          </div>
        </>
      );
    else if (section === "email") below = <UserEmailSection user={user} header={header} />;
    else if (section === "prefix")
      below = (
        <UserPrefixSection user={user} header={() => header()} onBack={toTab} onChanged={changed} />
      );
    else
      below = (
        <UserChangeForm
          key={`${user.id}:${section}`}
          user={user}
          change={section}
          currentUserId={currentUserId}
          onDone={toTab}
          onChanged={changed}
          header={header}
        />
      );
  }

  const passkeys = securityState.status === "ready" ? securityState.value.passkeys : null;
  // An automation test account has no Email, Passkey, mailbox or NAS: only its key and roles.
  const automation = isAutomation(user);
  const tabs = automation
    ? userTabs.filter((value) => ["overview", "roles", "activity"].includes(value))
    : userTabs;
  let content;
  if (tab === "roles")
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
      <AuditActivity filters={{ subject: user.id }} link={{ subject: user.id }} selfId={user.id} />
    );
  else
    content = (
      <>
        {automation ? (
          <AutomationOverview user={user} onChanged={changed} />
        ) : (
          <UserOverviewTab user={user} go={nav.go} />
        )}
        {user.id !== currentUserId && (
          <DeleteUser
            user={user}
            onDeleted={() => {
              onChanged();
              nav.replace({ name: "list" });
            }}
          />
        )}
      </>
    );

  const summaries: Partial<Record<UserTab, string | undefined>> = {
    roles: roleText(user.roles),
    security: passkeys === null ? undefined : `${passkeySummary(passkeys)} Passkey`,
    nas: nasLabel(user.nasTier),
  };
  return (
    <div className={swap.fade}>
      <SectionLayout
        label={`${user.displayName} 的頁面`}
        value={tab}
        onSelect={(value) => nav.replace(at(value))}
        pages={withIcons(
          tabs.map((value) => ({
            value,
            label: userTabLabel[value],
            href: viewPath(at(value)),
            summary: summaries[value],
            tone:
              value === "security" && passkeys === 0 && user.status === "ACTIVE" && !automation
                ? "warn"
                : undefined,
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
        crumbs={
          section
            ? crumbs.slice(0, tab === "overview" ? -1 : -2)
            : tab === "overview"
              ? crumbs
              : crumbs.slice(0, -1)
        }
        below={section ? { key: section } : null}
        root="overview"
        phoneRoot="list+content"
        header={
          <PageHeader
            phoneTitle="bar"
            breadcrumbs={crumbs}
            title={
              <span className="inline-flex items-center gap-3">
                <InitialAvatar name={user.displayName} className="size-9 text-sm" />
                {user.displayName}
              </span>
            }
            navTitle={user.displayName}
            status={
              <span className="inline-flex items-center gap-1.5">
                {/* Active is the normal state: only 待啟用 and 停用 are named. */}
                {user.status !== "ACTIVE" && (
                  <StatusBadge label={statusLabel[user.status]} tone={statusTone[user.status]} />
                )}
                {automation && <Chip label="自動化" tone="warn" />}
              </span>
            }
            subtitle={
              automation
                ? `@${user.username} · 自動化測試帳號`
                : `@${user.username} · ${user.email}`
            }
            copyId={{ value: user.id, label: "帳號 ID" }}
            refreshing={resource.status === "ready" && resource.refreshing}
            className="lg:mb-6"
          />
        }
      >
        {section ? below : content}
      </SectionLayout>
    </div>
  );
}

/** The NAS account Portal made for this person, if any, and a way to its page. */
function UserNasAccount({ user }: { user: AdminUser }) {
  const [overview] = useResource(getNasOverview, ["nas", "admin"], true, true);
  if (overview.status !== "ready") return null;
  const account = overview.value.items.find((item) => item.userId === user.id);
  if (!account) return null;
  return (
    <Section caption="NAS 帳號">
      <NavigationRow
        icon={HardDrive}
        title={account.username}
        subtitle={account.tier === "ADMIN" ? "NAS 管理員" : "NAS 一般成員"}
        value={nasStatus[account.status]}
        tone={rowTone[nasTone[account.status]]}
        href={`/admin/nas/${account.userId}`}
      />
    </Section>
  );
}
