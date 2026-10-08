import type { Prisma } from "../../generated/prisma/client.ts";

/**
 * Who may use a mailbox. Personal mailboxes: only their explicit owner, never through a role.
 * Shared and quarantine mailboxes: explicit per-person grants, or everyone holding a granted
 * role (the role must still be held when the request arrives).
 */
const grants = (userId: string, manage: boolean): Prisma.MailboxWhereInput[] => [
  { access: { some: { userId, ...(manage ? { canManage: true } : {}) } } },
  {
    roleAccess: {
      some: { ...(manage ? { canManage: true } : {}), role: { users: { some: { userId } } } },
    },
  },
];

const rule = (userId: string, manage: boolean): Prisma.MailboxWhereInput => ({
  enabled: true,
  OR: [
    {
      kind: "personal",
      ownerId: userId,
      access: { some: { userId, ...(manage ? { canManage: true } : {}) } },
    },
    { kind: { not: "personal" }, OR: grants(userId, manage) },
  ],
});

/** Mailboxes the account may read. */
export const mailboxWhere = (userId: string) => rule(userId, false);

/** Mailboxes the account may manage (trash, restore, permanently delete). */
export const manageableWhere = (userId: string) => rule(userId, true);
