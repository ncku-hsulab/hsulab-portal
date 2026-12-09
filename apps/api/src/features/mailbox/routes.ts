import { createRoute, z } from "@hono/zod-openapi";
import { createHash, timingSafeEqual } from "node:crypto";
import { signMailRequest, verifyMailRequest } from "../../../../../packages/mail-auth.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import {
  cleanMail,
  createMailStorage,
  currentMailHtml,
  ingestMail,
  purgeMail,
  storedAttachments,
} from "./storage.ts";
import {
  createMailboxSchema,
  mailEnvelopeSchema,
  mailboxSchema,
  mailListSchema,
  mailMessageSchema,
  mailQuerySchema,
  mailStateSchema,
  mailVersionSchema,
} from "./contracts.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { mailboxWhere, manageableWhere } from "./access.ts";
import { mailPlacement } from "./placement.ts";
import type { Context } from "hono";
import { effectiveRoles } from "../../lib/security.ts";

/** Live, not-yet-purged messages within a placement scope (see placement.ts). */
const visible = (scope: Prisma.MailMessageWhereInput): Prisma.MailMessageWhereInput => ({
  ready: true,
  purgedAt: null,
  purgeLeaseUntil: null,
  AND: [scope, { OR: [{ purgeAfter: null }, { purgeAfter: { gt: new Date() } }] }],
});
const params = z.object({ id: z.uuid() });
const binary = {
  description: "Private download",
  content: { "application/octet-stream": { schema: z.string().openapi({ format: "binary" }) } },
};

export function registerMailRoutes(context: RouteContext) {
  const { app, db, config, authenticateRequest } = context;
  const storage = createMailStorage(config);
  const specifications = [
    createRoute({
      method: "get",
      path: "/api/v1/mail/mailboxes",
      responses: {
        200: json(z.array(mailboxSchema)),
        401: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    createRoute({
      method: "post",
      path: "/api/v1/mail/mailboxes",
      request: { body: json(createMailboxSchema) },
      responses: {
        201: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    createRoute({
      method: "get",
      path: "/api/v1/mail/messages",
      request: { query: mailQuerySchema },
      responses: {
        200: json(mailListSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    createRoute({
      method: "get",
      path: "/api/v1/mail/messages/{id}",
      request: { params },
      responses: {
        200: json(mailMessageSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    createRoute({
      method: "patch",
      path: "/api/v1/mail/messages/{id}/state",
      request: { params, body: json(mailStateSchema) },
      responses: {
        200: json(mailMessageSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    ...["trash", "restore"].map((action) =>
      createRoute({
        method: "post",
        path: `/api/v1/mail/messages/{id}/${action}`,
        request: { params, body: json(mailVersionSchema) },
        responses: {
          200: json(mailMessageSchema),
          401: json(errorSchema),
          403: json(errorSchema),
          404: json(errorSchema),
          409: json(errorSchema),
          503: json(errorSchema),
        },
      }),
    ),
    createRoute({
      method: "delete",
      path: "/api/v1/mail/messages/{id}",
      request: { params, body: json(mailVersionSchema) },
      responses: {
        204: { description: "Permanently deleted" },
        202: json(z.object({ pending: z.literal(true) }).openapi("MailDeletePending")),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    createRoute({
      method: "get",
      path: "/api/v1/mail/messages/{id}/raw",
      request: { params },
      responses: {
        200: binary,
        401: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    createRoute({
      method: "get",
      path: "/api/v1/mail/messages/{id}/attachments/{attachmentId}",
      request: { params: params.extend({ attachmentId: z.uuid() }) },
      responses: {
        200: binary,
        401: json(errorSchema),
        404: json(errorSchema),
        503: json(errorSchema),
      },
    }),
  ];
  async function relay(c: Context): Promise<Response> {
    const auth = await authenticateRequest(c);
    if (!auth) return c.json({ error: "unauthorized" }, 401);
    if (!config.MAILBOX_WORKER_ORIGIN || !config.MAILBOX_SIGNING_JWK)
      return c.json({ error: "mail_unavailable" }, 503);
    const url = new URL(c.req.url);
    const path = url.pathname.replace(/^\/api\/v1/, "") + url.search;
    const body = new Uint8Array(await c.req.arrayBuffer());
    const token = await signMailRequest(
      config.MAILBOX_SIGNING_JWK,
      { id: auth.user.id, sessionId: auth.sessionId },
      c.req.method,
      path,
      body,
    );
    try {
      const channel = config.MAILBOX_WORKER_CHANNEL === "development" ? "/development" : "";
      const response = await fetch(config.MAILBOX_WORKER_ORIGIN + channel + path, {
        method: c.req.method,
        ...(body.length ? { body } : {}),
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        signal: AbortSignal.timeout(50_000),
        redirect: "error",
      });
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      headers.delete("Set-Cookie");
      // Node fetch decodes upstream compression before exposing response.body.
      headers.delete("Content-Encoding");
      headers.delete("Content-Length");
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return c.json({ error: "mail_unavailable" }, 503);
    }
  }
  for (const route of specifications) app.openapi(route, relay);

  app.all("/api/v1/internal/mail/*", async (c) => {
    if (!config.MAILBOX_STORAGE_TOKEN || !storage)
      return c.json({ error: "mail_unavailable" }, 503);
    const token = c.req.header("authorization")?.replace(/^Bearer /, "") ?? "";
    const digest = (v: string) => createHash("sha256").update(v).digest();
    if (!timingSafeEqual(digest(token), digest(config.MAILBOX_STORAGE_TOKEN)))
      return c.json({ error: "unauthorized" }, 401);
    if (c.req.path === "/api/v1/internal/mail/ingest" && c.req.method === "POST") {
      const parsed = mailEnvelopeSchema.safeParse({
        id: c.req.header("x-mail-delivery"),
        sender: decodeURIComponent(c.req.header("x-mail-from") ?? ""),
        recipient: decodeURIComponent(c.req.header("x-mail-to") ?? ""),
      });
      if (!parsed.success) return c.json({ error: "invalid_envelope" }, 400);
      await ingestMail(
        db,
        storage,
        parsed.data,
        new Uint8Array(await c.req.arrayBuffer()),
        config.MAILBOX_STORAGE_LIMIT_BYTES,
      );
      return c.json({ ok: true }, 201);
    }
    if (c.req.path === "/api/v1/internal/mail/cleanup" && c.req.method === "POST")
      return c.json({ removed: await cleanMail(db, storage) });
    if (!config.MAILBOX_VERIFY_JWK) return c.json({ error: "mail_unavailable" }, 503);
    const url = new URL(c.req.url);
    const path = url.pathname.replace(/^\/api\/v1\/internal/, "") + url.search;
    const body = new Uint8Array(await c.req.arrayBuffer());
    let actor;
    try {
      actor = await verifyMailRequest(
        config.MAILBOX_VERIFY_JWK,
        c.req.header("x-mail-assertion") ?? "",
        c.req.method,
        path,
        body,
      );
    } catch {
      return c.json({ error: "unauthorized" }, 401);
    }
    const session = await db.session.findFirst({
      where: {
        id: actor.sessionId,
        userId: actor.id,
        revokedAt: null,
        recoveryOnly: false,
        expiresAt: { gt: new Date() },
        user: { status: "ACTIVE", mfaRecoveryRequired: false },
      },
      include: { user: { include: { roles: { include: { role: true } } } } },
    });
    if (!session) return c.json({ error: "unauthorized" }, 401);
    const userId = actor.id;
    // Which mailboxes this account reads and manages, and where each message lives now.
    const [place, readable, manageable] = await Promise.all([
      mailPlacement(db),
      db.mailbox.findMany({ where: mailboxWhere(userId), orderBy: { label: "asc" } }),
      db.mailbox.findMany({ where: manageableWhere(userId), select: { id: true } }),
    ]);
    const messageWhere = visible(place.within(readable));
    const manages = new Set(manageable.map((box) => box.id));
    const fail = (error: string, status: 400 | 403 | 404 | 409) => c.json({ error }, status);
    const rowDto = (
      row: Prisma.MailMessageGetPayload<{ include: { states: true } }>,
      full: boolean,
    ) => {
      const state = row.states.find((s) => s.userId === userId);
      return mailMessageSchema.parse({
        id: row.id,
        mailboxId: place.mailboxOf(row.recipient),
        recipient: row.recipient,
        from: { name: row.senderName, address: row.sender },
        subject: row.subject,
        receivedAt: row.receivedAt.toISOString(),
        body: full ? row.body : row.body.slice(0, 160),
        // Sanitized HTML is only sent with the full message, never in list pages.
        html: full ? row.html : null,
        attachments: storedAttachments.parse(row.attachments).map(({ key: _key, ...file }) => file),
        remoteContentBlocked: row.remoteContentBlocked,
        read: state?.read ?? false,
        starred: state?.starred ?? false,
        archived: state?.archived ?? false,
        trashedAt: row.trashedAt?.toISOString() ?? null,
        version: row.version,
        stateVersion: state?.version ?? 0,
        parseStatus: row.parseStatus,
      });
    };
    if (url.pathname.endsWith("/mail/mailboxes")) {
      if (c.req.method === "POST") {
        if (
          !effectiveRoles(
            session.user,
            session.user.roles.map((r) => r.role.key),
          ).includes("admin")
        )
          return fail("forbidden", 403);
        const parsed = createMailboxSchema.safeParse(JSON.parse(new TextDecoder().decode(body)));
        if (!parsed.success) return fail("invalid_mailbox", 400);
        const input = parsed.data;
        const members =
          input.kind === "personal" ? [{ userId: input.ownerId!, canManage: true }] : input.members;
        if (
          !members.some((m) => m.canManage) ||
          new Set(members.map((m) => m.userId)).size !== members.length
        )
          return fail("invalid_members", 400);
        if (
          (await db.user.count({
            where: { id: { in: members.map((m) => m.userId) }, status: { not: "DISABLED" } },
          })) !== members.length
        )
          return fail("invalid_members", 400);
        if (await db.mailbox.findUnique({ where: { address: input.address } }))
          return fail("mailbox_exists", 409);
        await db.$transaction(async (tx) => {
          const box = await tx.mailbox.create({
            data: {
              label: input.label,
              address: input.address,
              kind: input.kind,
              ownerId: input.ownerId ?? null,
              access: { create: members },
            },
          });
          await tx.auditEvent.create({
            data: {
              actorId: userId,
              action: "mailbox.create",
              targetType: "mailbox",
              targetId: box.id,
              outcome: "success",
            },
          });
        });
        return c.json({ ok: true }, 201);
      }
      if (c.req.method !== "GET") return fail("not_found", 404);
      const output = await Promise.all(
        readable.map(async (box) => ({
          id: box.id,
          label: box.label,
          address: box.address ?? "",
          kind: box.kind,
          canManage: manages.has(box.id),
          unread: await db.mailMessage.count({
            where: {
              ...visible(place.of(box)),
              trashedAt: null,
              NOT: { states: { some: { userId, OR: [{ read: true }, { archived: true }] } } },
            },
          }),
        })),
      );
      return c.json(z.array(mailboxSchema).parse(output));
    }
    if (url.pathname.endsWith("/mail/messages") && c.req.method === "GET") {
      const parsed = mailQuerySchema.safeParse(Object.fromEntries(url.searchParams));
      if (!parsed.success) return fail("invalid_query", 400);
      const q = parsed.data;
      const stateMatch = (field: "read" | "starred" | "archived", value: boolean) => ({
        states: { some: { userId, [field]: value } },
      });
      const and: Prisma.MailMessageWhereInput[] = [
        messageWhere,
        // "All" is every readable mailbox except quarantine; one mailbox must be readable.
        place.within(
          q.mailboxId === "all"
            ? readable.filter((box) => box.id !== place.quarantineId)
            : readable.filter((box) => box.id === q.mailboxId),
        ),
        { trashedAt: q.folder === "trash" ? { not: null } : null },
      ];
      if (q.folder === "starred") and.push(stateMatch("starred", true));
      if (q.folder === "archive") and.push(stateMatch("archived", true));
      if (q.folder === "inbox") and.push({ NOT: stateMatch("archived", true) });
      if (q.unreadOnly === "true") and.push({ NOT: stateMatch("read", true) });
      if (q.query.trim()) {
        const needle = q.query.trim().replace(/[\\%_]/g, "\\$&");
        and.push({
          OR: ["sender", "senderName", "recipient", "subject"].map((field) => ({
            [field]: { contains: needle, mode: "insensitive" },
          })),
        });
      }
      if (q.before) {
        const cursor = await db.mailMessage.findFirst({
          where: { ...messageWhere, id: q.before },
        });
        if (!cursor) return fail("not_found", 404);
        and.push({
          OR: [
            { receivedAt: { lt: cursor.receivedAt } },
            { receivedAt: cursor.receivedAt, id: { lt: cursor.id } },
          ],
        });
      }
      const rows = await db.mailMessage.findMany({
        where: { AND: and },
        include: { states: { where: { userId } } },
        orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
        take: 51,
      });
      const items = rows.slice(0, 50);
      return c.json({
        items: items.map((r) => rowDto(r, false)),
        nextCursor: rows.length > 50 ? items.at(-1)!.id : null,
        checkedAt: new Date().toISOString(),
      });
    }
    const match = url.pathname.match(
      /\/mail\/messages\/([a-f0-9-]{36})(?:\/(state|trash|restore|raw|attachments\/([a-f0-9-]{36})))?$/,
    );
    if (!match || !z.uuid().safeParse(match[1]).success) return fail("not_found", 404);
    const id = match[1]!;
    const action = match[2];
    const row = await db.mailMessage.findFirst({
      where: { ...messageWhere, id },
      include: { states: { where: { userId } } },
    });
    if (!row) return fail("not_found", 404);
    if (c.req.method === "GET") {
      if (!action) {
        const fresh = storage ? await currentMailHtml(db, storage, row) : null;
        return c.json(rowDto(fresh ? { ...row, ...fresh } : row, true));
      }
      if (action !== "raw" && !action.startsWith("attachments/")) return fail("not_found", 404);
      const attachment = storedAttachments
        .parse(row.attachments)
        .find((file) => file.id === match[3]);
      const key = action === "raw" ? row.objectKeys[0] : attachment?.key;
      if (!key) return fail("not_found", 404);
      const file = await storage.read(key);
      return new Response(file.stream, {
        headers: {
          "Content-Type": "application/octet-stream",
          "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(action === "raw" ? `${id}.eml` : attachment!.filename)}`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
          ...(file.size !== undefined ? { "Content-Length": String(file.size) } : {}),
        },
      });
    }
    if (action === "state" && c.req.method === "PATCH") {
      if (row.trashedAt) return fail("not_found", 404);
      const parsed = mailStateSchema.safeParse(JSON.parse(new TextDecoder().decode(body)));
      if (!parsed.success) return fail("invalid_state", 400);
      const { version, ...values } = parsed.data;
      await db.mailUserState.createMany({
        data: [{ messageId: id, userId }],
        skipDuplicates: true,
      });
      const changed = await db.mailUserState.updateMany({
        where: { messageId: id, userId, version, message: messageWhere },
        data: {
          ...(values.read !== undefined ? { read: values.read } : {}),
          ...(values.starred !== undefined ? { starred: values.starred } : {}),
          ...(values.archived !== undefined ? { archived: values.archived } : {}),
          version: { increment: 1 },
        },
      });
      if (!changed.count) return fail("mail_version_conflict", 409);
    } else {
      const home = place.mailboxOf(row.recipient);
      if (!home || !manages.has(home)) return fail("forbidden", 403);
      const parsed = mailVersionSchema.safeParse(JSON.parse(new TextDecoder().decode(body)));
      if (!parsed.success) return fail("invalid_version", 400);
      if (!action && c.req.method === "DELETE") {
        if (!row.trashedAt) return fail("mail_not_in_trash", 409);
        const result = await purgeMail(db, storage, id, parsed.data.version, userId);
        if (result === false) return fail("mail_version_conflict", 409);
        if (result === "pending") return c.json({ pending: true }, 202);
        return c.body(null, 204);
      }
      if (c.req.method !== "POST" || !["trash", "restore"].includes(action ?? ""))
        return fail("not_found", 404);
      const trash = action === "trash";
      if (trash === Boolean(row.trashedAt)) {
        if (row.version !== parsed.data.version) return fail("mail_version_conflict", 409);
        return c.json(rowDto(row, true));
      }
      const now = new Date();
      const changed = await db.$transaction(async (tx) => {
        const changed = await tx.mailMessage.updateMany({
          // Still in the same, manageable mailbox: an address change meanwhile makes this a no-op.
          where: {
            id,
            version: parsed.data.version,
            AND: [messageWhere, place.of(readable.find((box) => box.id === home)!)],
          },
          data: {
            trashedAt: trash ? now : null,
            purgeAfter: trash ? new Date(now.getTime() + 30 * 86400_000) : null,
            version: { increment: 1 },
          },
        });
        if (changed.count)
          await tx.auditEvent.create({
            data: {
              actorId: userId,
              action: trash ? "mail.trash" : "mail.restore",
              targetType: "mail",
              targetId: id,
              outcome: "success",
            },
          });
        return changed.count;
      });
      if (!changed) return fail("mail_version_conflict", 409);
    }
    const updated = await db.mailMessage.findFirstOrThrow({
      where: { ...messageWhere, id },
      include: { states: { where: { userId } } },
    });
    return c.json(rowDto(updated, true));
  });
}
