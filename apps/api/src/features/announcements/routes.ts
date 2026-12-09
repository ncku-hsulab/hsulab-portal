import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { unsafeLink } from "./markdown.ts";
import {
  announcementDetail,
  audienceLimits,
  audienceOptions,
  audienceReach,
  canPost,
  dailyLimit,
  checkAudience,
  deleteAnnouncement,
  deletionImpact,
  editAnnouncement,
  listAnnouncements,
  markRead,
  postAnnouncement,
  unreadCount,
  type Viewer,
} from "./service.ts";
import { announcementCategories } from "./topic.ts";

const category = z.enum(announcementCategories);
const emailMode = z.enum(["OFF", "OPT_IN", "FORCED"]);
const person = z.object({ id: z.uuid(), username: z.string(), displayName: z.string() });
const window = z.object({ start: z.iso.datetime(), end: z.iso.datetime() });

const summarySchema = z
  .object({
    id: z.uuid(),
    title: z.string(),
    /** One plain paragraph of the body. */
    excerpt: z.string(),
    category: category.nullable(),
    pinned: z.boolean(),
    maintenance: window.nullable(),
    expiresAt: z.iso.datetime().nullable(),
    createdAt: z.iso.datetime(),
    editedAt: z.iso.datetime().nullable(),
    /** Null once the author's account was removed. */
    author: person.nullable(),
    mine: z.boolean(),
    read: z.boolean(),
  })
  .openapi("AnnouncementSummary");
const listSchema = z
  .object({ items: z.array(summarySchema), unread: z.number().int() })
  .openapi("AnnouncementList");
const detailSchema = summarySchema
  .extend({
    /** Markdown subset; render as text, never as HTML. */
    body: z.string(),
    expired: z.boolean(),
    audience: z.object({
      all: z.boolean(),
      roles: z.array(z.object({ id: z.uuid(), name: z.string() })),
      people: z.array(person),
    }),
    delivery: z.object({ push: z.boolean(), email: emailMode, recipients: z.number().int() }),
    can: z.object({ edit: z.boolean(), delete: z.boolean() }),
  })
  .openapi("Announcement");
const audienceSchema = z
  .object({
    all: z.boolean(),
    roleIds: z.array(z.uuid()).max(audienceLimits.roles),
    userIds: z.array(z.uuid()).max(audienceLimits.people),
  })
  .strict()
  .openapi("AnnouncementAudience");

const title = z.string().trim().min(1).max(120);
const body = z.string().trim().min(1).max(20_000);
const maintenance = window
  .refine((value) => Date.parse(value.end) > Date.parse(value.start), {
    message: "end must be after start",
  })
  .nullable();
const fields = {
  title,
  body,
  category: category.nullable(),
  pinned: z.boolean(),
  maintenance,
  expiresAt: z.iso.datetime().nullable(),
};
const createSchema = z
  .object({
    ...fields,
    category: fields.category.default(null),
    pinned: fields.pinned.default(false),
    maintenance: fields.maintenance.default(null),
    expiresAt: fields.expiresAt.default(null),
    audience: audienceSchema,
    push: z.boolean().default(true),
    email: emailMode.default("OFF"),
  })
  .strict()
  .openapi("CreateAnnouncement");
const updateSchema = z
  .object({
    title: title.optional(),
    body: body.optional(),
    category: fields.category.optional(),
    pinned: fields.pinned.optional(),
    maintenance: fields.maintenance.optional(),
    expiresAt: fields.expiresAt.optional(),
  })
  .strict()
  .openapi("UpdateAnnouncement");
const createdSchema = z
  .object({ id: z.uuid(), recipients: z.number().int() })
  .openapi("AnnouncementCreated");
const rateLimitedSchema = z
  .object({
    error: z.literal("rate_limited"),
    /** Which limit: this poster's hour or day, or the whole site's day. */
    scope: z.enum(["hour", "day", "site"]),
    limit: z.number().int(),
    retryAt: z.iso.datetime(),
  })
  .openapi("AnnouncementRateLimited");
const reachSchema = z
  .object({
    /** People it would reach (the poster left out). */
    recipients: z.number().int(),
    /** Of them, with a verified address and 公告 email turned on. */
    emailOptIn: z.number().int(),
    /** Of them, with a verified address (who 一定寄出 reaches). */
    emailVerified: z.number().int(),
    /** Of them, with 公告 push turned off. */
    pushOff: z.number().int(),
  })
  .openapi("AnnouncementReach");
const optionsSchema = z
  .object({
    roles: z.array(
      z.object({
        id: z.uuid(),
        key: z.string(),
        name: z.string(),
        team: z.boolean(),
        members: z.number().int(),
      }),
    ),
    people: z.array(person),
    /** What this person may choose when posting. */
    poster: z.object({
      canPost: z.boolean(),
      canForceEmail: z.boolean(),
      canPin: z.boolean(),
      dailyLimit: z.number().int(),
      canTargetAll: z.boolean(),
    }),
  })
  .openapi("AnnouncementOptions");
const deletionSchema = z
  .object({
    recipients: z.number().int(),
    reads: z.number().int(),
    notifications: z.number().int(),
    unread: z.number().int(),
    pendingDeliveries: z.number().int(),
  })
  .openapi("AnnouncementDeletion");
const idParam = z.object({ id: z.uuid() });

/** A 10 000-character body in CJK is about 30 KB of UTF-8; posting and editing take up to 64 KB. */
export const ANNOUNCEMENT_BODY_LIMIT = 65_536;
export const ANNOUNCEMENT_PATH = /^\/api\/v1\/announcements(?:\/[^/]+)?$/;
const errors = { 400: json(errorSchema), 401: json(errorSchema) };

/** A body or a time the API refuses before touching the database, or null. */
function contentProblem(input: {
  body?: string | undefined;
  expiresAt?: string | null | undefined;
}): string | null {
  if (input.body !== undefined && unsafeLink(input.body)) return "invalid_link";
  if (input.expiresAt && Date.parse(input.expiresAt) <= Date.now()) return "expiry_in_past";
  return null;
}

/**
 * 公告 under /api/v1/announcements: list, one announcement, post, edit, delete, read state, and
 * the picker's roles and people. Every check is here on the server; the dashboard and the CLI
 * call the same operations.
 */
export function registerAnnouncementRoutes({ app, db, authenticateRequest }: RouteContext): void {
  async function viewer(c: Context): Promise<Viewer | null> {
    const auth = await authenticateRequest(c);
    return auth
      ? { userId: auth.user.id, roleKeys: auth.roles, isAdmin: hasAdminRole(auth) }
      : null;
  }

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "get",
      path: "/api/v1/announcements",
      description:
        "Announcements one may read, pinned first and then newest first (at most 200). `status=expired` lists the expired ones.",
      request: { query: z.object({ status: z.enum(["current", "expired"]).optional() }) },
      responses: { 200: json(listSchema), ...errors },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json(await listAnnouncements(db, me, c.req.valid("query").status ?? "current"), 200);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "get",
      path: "/api/v1/announcements/unread-count",
      responses: {
        200: json(z.object({ unread: z.number().int() }).openapi("AnnouncementUnread")),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json({ unread: await unreadCount(db, me) }, 200);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "get",
      path: "/api/v1/announcements/options",
      description: "Roles and people one may address, and what this poster may choose.",
      responses: { 200: json(optionsSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (!canPost(me)) return c.json({ error: "forbidden" }, 403);
      const options = await audienceOptions(db);
      return c.json(
        {
          ...options,
          poster: {
            canPost: true,
            canForceEmail: me.isAdmin,
            canPin: me.isAdmin,
            dailyLimit: dailyLimit(me),
            canTargetAll: me.isAdmin,
          },
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "post",
      path: "/api/v1/announcements/reach",
      description: "How many people an audience reaches, and how many of them get email or push.",
      request: { body: json(z.object({ audience: audienceSchema }).strict()) },
      responses: { 200: json(reachSchema), ...errors, 403: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (!canPost(me)) return c.json({ error: "forbidden" }, 403);
      const { audience } = c.req.valid("json");
      const problem = await checkAudience(db, audience);
      if (problem && problem !== "audience_empty") return c.json({ error: problem }, 400);
      return c.json(await audienceReach(db, me.userId, audience), 200);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "post",
      path: "/api/v1/announcements",
      description:
        "Posts an announcement and notifies its audience. A member posts 5 a day (all members together 60 a day); an administrator 10 an hour and 30 a day, apart from members. Only administrators address everyone (`audience.all`), pin, or send email to everyone (FORCED).",
      request: { body: json(createSchema) },
      responses: {
        201: json(createdSchema),
        ...errors,
        403: json(errorSchema),
        429: json(rateLimitedSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (!canPost(me)) return c.json({ error: "forbidden" }, 403);
      const input = c.req.valid("json");
      if (input.email === "FORCED" && !me.isAdmin)
        return c.json({ error: "email_force_admin_only" }, 403);
      if (input.pinned && !me.isAdmin) return c.json({ error: "pin_admin_only" }, 403);
      if (input.audience.all && !me.isAdmin)
        return c.json({ error: "audience_all_admin_only" }, 403);
      const problem = contentProblem(input) ?? (await checkAudience(db, input.audience));
      if (problem) return c.json({ error: problem }, 400);
      const result = await postAnnouncement(db, me, input);
      if (!result.ok) {
        const seconds = Math.max(1, Math.ceil((result.retryAt.getTime() - Date.now()) / 1000));
        c.header("Retry-After", String(seconds));
        return c.json(
          {
            error: "rate_limited" as const,
            scope: result.scope,
            limit: result.limit,
            retryAt: result.retryAt.toISOString(),
          },
          429,
        );
      }
      return c.json({ id: result.id, recipients: result.recipients }, 201);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "get",
      path: "/api/v1/announcements/{id}",
      request: { params: idParam },
      responses: { 200: json(detailSchema), ...errors, 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const found = await announcementDetail(db, me, c.req.valid("param").id);
      if (!found) return c.json({ error: "not_found" }, 404);
      return c.json(found, 200);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "patch",
      path: "/api/v1/announcements/{id}",
      description:
        "The author edits the text, category, maintenance window, expiry and (administrators) the pin. The audience and delivery are fixed once posted; nobody is notified again.",
      request: { params: idParam, body: json(updateSchema) },
      responses: { 200: json(okSchema), ...errors, 403: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const patch = c.req.valid("json");
      if (patch.pinned && !me.isAdmin) return c.json({ error: "pin_admin_only" }, 403);
      const problem = contentProblem(patch);
      if (problem) return c.json({ error: problem }, 400);
      const result = await editAnnouncement(db, me, c.req.valid("param").id, patch);
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "forbidden") return c.json({ error: "forbidden" }, 403);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "get",
      path: "/api/v1/announcements/{id}/deletion",
      description: "What deleting takes with it (recipients' inbox items, unsent deliveries).",
      request: { params: idParam },
      responses: {
        200: json(deletionSchema),
        ...errors,
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const impact = await deletionImpact(db, me, c.req.valid("param").id);
      if (impact === "not_found") return c.json({ error: "not_found" }, 404);
      if (impact === "forbidden") return c.json({ error: "forbidden" }, 403);
      return c.json(impact, 200);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "delete",
      path: "/api/v1/announcements/{id}",
      description:
        "The author or an administrator deletes it, with its inbox items. Never refused otherwise.",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors, 403: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const result = await deleteAnnouncement(db, me, c.req.valid("param").id);
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "forbidden") return c.json({ error: "forbidden" }, 403);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "post",
      path: "/api/v1/announcements/{id}/read",
      description: "Marks it read (and its inbox item).",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors, 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const marked = await markRead(db, me, [c.req.valid("param").id]);
      if (!marked) return c.json({ error: "not_found" }, 404);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      tags: ["公告"],
      method: "post",
      path: "/api/v1/announcements/read-all",
      description: "Marks every unread announcement read (and their inbox items).",
      responses: {
        200: json(z.object({ marked: z.number().int() }).openapi("AnnouncementsMarked")),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json({ marked: await markRead(db, me, null) }, 200);
    },
  );
}
