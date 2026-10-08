import { jsonBody, request } from "@/api/client";
import { choice, flag, integer, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type MailboxAdminOverview = components["schemas"]["MailboxAdminOverview"];
export type AdminMailbox = components["schemas"]["AdminMailbox"];
export type MailboxPerson = components["schemas"]["MailboxPerson"];
export type CreateMailboxInput = components["schemas"]["CreateAdminMailbox"];
export type MailboxKind = AdminMailbox["kind"];
export type Grant = { canManage: boolean };
export type MemberGrant = AdminMailbox["members"][number];
export type RoleGrant = AdminMailbox["roles"][number];

const nullableText = (value: unknown) => (value === null ? null : text(value));

function parseMailbox(value: unknown): AdminMailbox {
  const data = record(value);
  return {
    id: text(data.id),
    label: text(data.label),
    address: nullableText(data.address),
    kind: choice(data.kind, ["personal", "shared", "quarantine"]),
    enabled: flag(data.enabled),
    ownerId: nullableText(data.ownerId),
    members: items(data.members, (item) => {
      const grant = record(item);
      return { userId: text(grant.userId), canManage: flag(grant.canManage) };
    }),
    roles: items(data.roles, (item) => {
      const grant = record(item);
      return { key: text(grant.key), canManage: flag(grant.canManage) };
    }),
    messages: integer(data.messages),
    revision: integer(data.revision),
  };
}

export async function loadMailboxAdmin(signal: AbortSignal): Promise<MailboxAdminOverview> {
  const data = record(await request("/admin/mailboxes", { signal }));
  return {
    domain: text(data.domain),
    mailboxes: items(data.mailboxes, parseMailbox),
    people: items(data.people, (item) => {
      const person = record(item);
      return {
        id: text(person.id),
        username: text(person.username),
        displayName: text(person.displayName),
        status: choice(person.status, ["PENDING", "ACTIVE", "DISABLED"]),
      };
    }),
    roles: items(data.roles, (item) => {
      const role = record(item);
      return { key: text(role.key), label: text(role.label) };
    }),
  };
}

export async function createMailbox(input: CreateMailboxInput): Promise<AdminMailbox> {
  return parseMailbox(await request("/admin/mailboxes", jsonBody("POST", input)));
}

export async function updateMailbox(
  id: string,
  expectedRevision: number,
  changes: Partial<Pick<AdminMailbox, "label" | "enabled" | "members" | "roles">>,
): Promise<AdminMailbox> {
  return parseMailbox(
    await request(
      `/admin/mailboxes/${encodeURIComponent(id)}`,
      jsonBody("PATCH", { expectedRevision, ...changes }),
    ),
  );
}

/** What each server refusal means for the person editing. */
export const mailboxErrors: Record<string, string> = {
  mailbox_exists: "這個地址已經有信箱了。",
  mailbox_changed: "其他人剛改過這個信箱，已重新載入，請再改一次。",
  manager_required: "至少要有一個角色或成員可以管理。",
  personal_grants: "個人信箱只屬於擁有者，不能再加角色或成員。",
  duplicate_grant: "同一個角色或成員只能出現一次。",
  invalid_members: "有成員不存在或已停用。",
  invalid_owner: "擁有者不存在或已停用。",
  owner_required: "個人信箱需要指定擁有者。",
  unknown_role: "有角色已不存在，請重新整理。",
  quarantine_required: "隔離匣負責接收未知收件人的信，不能停用。",
};
