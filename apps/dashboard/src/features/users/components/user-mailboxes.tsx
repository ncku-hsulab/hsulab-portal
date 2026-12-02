import { Inbox, MailX, ShieldAlert, UserRound, UsersRound } from "lucide-react";
import type { AdminUser } from "@/api/contract";
import { InsetGroup, Row } from "@/components/inset-group";
import { DataState, EmptyState } from "@/components/page-layout";
import { useResource } from "@/hooks/use-resource";
import { loadMailboxAdmin, type AdminMailbox } from "@/features/mailbox-admin/client";
import { roleText } from "@/lib/roles";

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
      how: member ? "直接授權" : `角色 ${roleText(roles.map((grant) => grant.key))}`,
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
  if (access.length === 0)
    return (
      <EmptyState
        icon={<Inbox />}
        title="沒有可讀的信箱"
        description="在信箱管理把此人或其角色加入共用信箱，或替此人建立個人信箱。"
      />
    );
  return (
    <InsetGroup caption="可讀的信箱" info="共用信箱的權限在信箱管理調整；個人信箱只屬於擁有者。">
      {access.map(({ box, how, manage }) => (
        <Row
          key={box.id}
          icon={box.enabled ? icons[box.kind] : MailX}
          label={box.label}
          detail={[box.address ?? "未知收件人", how, manage && "可管理", !box.enabled && "已停用"]
            .filter(Boolean)
            .join(" · ")}
          href={`/admin/mailboxes/m/${box.id}`}
        />
      ))}
    </InsetGroup>
  );
}
