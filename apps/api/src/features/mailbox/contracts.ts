import { z } from "@hono/zod-openapi";

// SMTP bounce addresses can contain '=' and other characters excluded by z.email's default.
const envelopeAddress = z
  .email({ pattern: z.regexes.html5Email })
  .max(254)
  .refine((address) => {
    const local = address.split("@")[0]!;
    return local.length <= 64 && local.split(".").every((part) => part.length > 0);
  });
export const mailEnvelopeSchema = z.object({
  id: z.uuid(),
  sender: envelopeAddress.or(z.literal("")),
  recipient: envelopeAddress,
});

export const mailAttachmentSchema = z
  .object({
    id: z.uuid(),
    filename: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number().int(),
    available: z.boolean(),
  })
  .openapi("MailAttachment");
export const mailboxSchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    address: z.string(),
    kind: z.enum(["personal", "shared", "quarantine"]),
    canManage: z.boolean(),
    unread: z.number().int(),
  })
  .openapi("Mailbox");
export const mailMessageSchema = z
  .object({
    id: z.uuid(),
    mailboxId: z.uuid(),
    recipient: z.string(),
    from: z.object({ name: z.string(), address: z.string() }),
    subject: z.string(),
    receivedAt: z.iso.datetime(),
    body: z.string(),
    /** Sanitized HTML (full message only); render only inside the sandboxed frame. */
    html: z.string().nullable(),
    attachments: z.array(mailAttachmentSchema),
    remoteContentBlocked: z.boolean(),
    read: z.boolean(),
    starred: z.boolean(),
    archived: z.boolean(),
    trashedAt: z.iso.datetime().nullable(),
    version: z.number().int(),
    stateVersion: z.number().int(),
    parseStatus: z.enum(["parsed", "raw_only"]),
  })
  .openapi("MailMessage");
export const mailListSchema = z
  .object({
    items: z.array(mailMessageSchema),
    nextCursor: z.uuid().nullable(),
    checkedAt: z.iso.datetime(),
  })
  .openapi("MailPage");
export const mailQuerySchema = z.object({
  mailboxId: z.union([z.uuid(), z.literal("all")]).default("all"),
  folder: z.enum(["inbox", "starred", "archive", "trash"]).default("inbox"),
  query: z.string().max(100).default(""),
  unreadOnly: z.enum(["true", "false"]).default("false"),
  before: z.uuid().optional(),
});
export const mailStateSchema = z
  .object({
    version: z.number().int().nonnegative(),
    read: z.boolean().optional(),
    starred: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .strict()
  .refine((v) => [v.read, v.starred, v.archived].some((v) => v !== undefined));
export const mailVersionSchema = z.object({ version: z.number().int().positive() }).strict();
export const createMailboxSchema = z
  .object({
    label: z.string().trim().min(1).max(80),
    address: z
      .email()
      .max(254)
      .transform((v) => v.toLowerCase())
      .refine((v) => v.endsWith("@hsulab.net")),
    kind: z.enum(["personal", "shared"]),
    ownerId: z.uuid().optional(),
    members: z.array(z.object({ userId: z.uuid(), canManage: z.boolean() })).max(100),
  })
  .strict()
  .refine((v) =>
    v.kind === "personal" ? Boolean(v.ownerId) && v.members.length === 0 : v.ownerId === undefined,
  );
