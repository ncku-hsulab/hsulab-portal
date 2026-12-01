import { Inbox, MailX, ShieldAlert, UserRound, UsersRound } from "lucide-react";
import type { AdminUser } from "@/api/contract";
import { DataState, EmptyState } from "@/components/page-layout";
import { Chip } from "@/components/resource-list";
import { useResource } from "@/hooks/use-resource";
import { loadMailboxAdmin, type AdminMailbox } from "@/features/mailbox-admin/client";
import { ResourceRow, RowIcon, Rows } from "@/components/rows";
import { roleText } from "@/lib/roles";
import { SectionTitle } from "./section-title";

export type MailboxAccess = { box: AdminMailbox; how: string; manage: boolean };

/** Which mailboxes a person can read, and why: owner, named member, or one of their roles. */
export function mailboxesOf(
  user: Pick<AdminUser, "id" | "roles">,
  mailboxes: readonly AdminMailbox[],
): MailboxAccess[] {
  const access: MailboxAccess[] = [];
  for (const box of mailboxes) {
    if (box.kind === "personal") {
      if (box.ownerId === user.id) access.push({ box, how: "擁有者", manage: true });
      continue;
    }
    const member = box.members.find((grant) => grant.userId === user.id);
    const roles = box.roles.filter((grant) => user.roles.includes(grant.key));
    if (!member && !roles.length) continue;
    const manage = Boolean(member?.canManage) || roles.some((grant) => grant.canManage);
    access.push({
      box,
      how: member ? "直接授權" : `透過角色 ${roleText(roles.map((grant) => grant.key))}`,
      manage,
    });
  }
  return access.sort((a, b) => a.box.label.localeCompare(b.box.label));
}

const icons = { personal: UserRound, shared: UsersRound, quarantine: ShieldAlert };

/** 信箱: the mailboxes this person reads, each opening its page in 信箱管理. */
export function UserMailboxesTab({ user }: { user: AdminUser }) {
  const [resource, reload] = useResource(loadMailboxAdmin, ["admin", "mailboxes"], true, true);
  if (resource.status !== "ready")
    return (
      <DataState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
      />
    );
  const access = mailboxesOf(user, resource.value.mailboxes);
  return (
    <>
      <SectionTitle
        title="信箱"
        description="此人可以讀的信箱。共用信箱的權限在信箱管理調整；個人信箱只屬於擁有者。"
      />
      {access.length === 0 ? (
        <EmptyState
          icon={<Inbox />}
          title="沒有可以讀的信箱"
          description="在信箱管理把此人或其角色加入共用信箱，或替此人建立個人信箱。"
        />
      ) : (
        <Rows label="可以讀的信箱">
          {access.map(({ box, how, manage }, index) => {
            const href = `/admin/mailboxes/m/${box.id}`;
            return (
              <ResourceRow
                key={box.id}
                index={index}
                href={href}
                leading={<RowIcon icon={box.enabled ? icons[box.kind] : MailX} />}
                muted={!box.enabled}
                title={box.label}
                trailing={
                  <>
                    {manage && <Chip label="可管理" tone="info" />}
                    {!box.enabled && <Chip label="已停用" />}
                  </>
                }
                meta={[box.address ?? "未知收件人", how].join(" · ")}
              />
            );
          })}
        </Rows>
      )}
    </>
  );
}
