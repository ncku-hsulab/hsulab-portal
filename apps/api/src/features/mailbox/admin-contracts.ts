import { z } from "@hono/zod-openapi";

export const MAIL_DOMAIN = "hsulab.net";

const memberGrant = z.object({ userId: z.uuid(), canManage: z.boolean() }).strict();
const roleGrant = z.object({ key: z.string().min(1).max(64), canManage: z.boolean() }).strict();
const label = z.string().trim().min(1).max(80);

export const mailboxPersonSchema = z
  .object({
    id: z.uuid(),
    username: z.string(),
    displayName: z.string(),
    status: z.enum(["PENDING", "ACTIVE", "DISABLED"]),
  })
  .openapi("MailboxPerson");

export const adminMailboxSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    address: z.string().nullable(),
    kind: z.enum(["personal", "shared", "quarantine"]),
    enabled: z.boolean(),
    ownerId: z.uuid().nullable(),
    members: z.array(memberGrant),
    roles: z.array(roleGrant),
    messages: z.number().int().nonnegative(),
    revision: z.number().int().positive(),
  })
  .openapi("AdminMailbox");

export const mailboxAdminOverviewSchema = z
  .object({
    domain: z.string(),
    mailboxes: z.array(adminMailboxSchema),
    people: z.array(mailboxPersonSchema),
    roles: z.array(z.object({ key: z.string(), label: z.string() })),
  })
  .openapi("MailboxAdminOverview");

export const createAdminMailboxSchema = z
  .object({
    label,
    address: z
      .email()
      .max(254)
      .transform((value) => value.toLowerCase())
      .refine((value) => value.endsWith(`@${MAIL_DOMAIN}`), { message: "domain" }),
    kind: z.enum(["personal", "shared"]),
    ownerId: z.uuid().optional(),
    members: z.array(memberGrant).max(100).default([]),
    roles: z.array(roleGrant).max(50).default([]),
  })
  .strict()
  .openapi("CreateAdminMailbox");

export const updateAdminMailboxSchema = z
  .object({
    expectedRevision: z.number().int().positive(),
    label: label.optional(),
    enabled: z.boolean().optional(),
    members: z.array(memberGrant).max(100).optional(),
    roles: z.array(roleGrant).max(50).optional(),
  })
  .strict()
  .openapi("UpdateAdminMailbox");

export type MemberGrant = z.infer<typeof memberGrant>;
export type RoleGrant = z.infer<typeof roleGrant>;
