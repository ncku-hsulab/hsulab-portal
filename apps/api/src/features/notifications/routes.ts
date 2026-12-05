import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { clientInfo } from "../../lib/device.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { overLimit, rateLimit } from "../../lib/rate-limit.ts";
import { performAction } from "./act.ts";
import {
  deleteNotifications,
  deleteRead,
  listInbox,
  markAllRead,
  markRead,
  readCount,
  unreadCount,
  type Viewer,
} from "./inbox.ts";
import {
  notificationSettings,
  registerPushSubscription,
  removePushSubscription,
  renamePushSubscription,
  saveNotificationSettings,
  sendTestPush,
} from "./preferences.ts";
import { categoryKeys, channels } from "./topics.ts";
import { createPushSender, pushPublicKey } from "./web-push.ts";

const category = z.enum(categoryKeys);
const channel = z.enum(channels);
const channelFlags = z.object({ inbox: z.boolean(), email: z.boolean(), push: z.boolean() });

const notificationSchema = z
  .object({
    id: z.uuid(),
    topic: z.string(),
    category,
    title: z.string(),
    body: z.string(),
    /** Dashboard-relative deep link. */
    url: z.string(),
    createdAt: z.iso.datetime(),
    readAt: z.iso.datetime().nullable(),
  })
  .openapi("Notification");
const inboxSchema = z
  .object({
    items: z.array(notificationSchema),
    nextCursor: z.uuid().nullable(),
    unread: z.number().int(),
  })
  .openapi("NotificationInbox");
const unreadSchema = z.object({ unread: z.number().int() }).openapi("NotificationUnread");
const readCountSchema = z.object({ read: z.number().int() }).openapi("NotificationReadCount");
const deletedSchema = z.object({ deleted: z.number().int() }).openapi("NotificationsDeleted");
const quietHoursSchema = z
  .object({
    /** Minutes after local midnight, in 15-minute steps. */
    start: z.number().int().min(0).max(1425).multipleOf(15),
    end: z.number().int().min(0).max(1425).multipleOf(15),
    timeZone: z.string().min(1).max(100),
  })
  .refine((value) => value.start !== value.end, { message: "start and end must differ" })
  .openapi("QuietHours");
const pushDeviceSchema = z
  .object({
    id: z.uuid(),
    endpoint: z.string(),
    label: z.string(),
    createdAt: z.iso.datetime(),
    lastSuccessAt: z.iso.datetime().nullable(),
    failing: z.boolean(),
  })
  .openapi("PushDevice");
const settingsSchema = z
  .object({
    categories: z.array(
      z.object({
        category,
        label: z.string(),
        hint: z.string(),
        /** Channels that cannot be turned off (security email). */
        required: z.array(channel),
        /** Channels this category never uses (no email copies of mail). */
        unavailable: z.array(channel),
        channels: channelFlags,
      }),
    ),
    quietHours: quietHoursSchema.nullable(),
    email: z.object({ available: z.boolean(), verified: z.boolean() }),
    push: z.object({ publicKey: z.string().nullable() }),
    devices: z.array(pushDeviceSchema),
  })
  .openapi("NotificationSettings");
const saveSettingsSchema = z
  .object({
    preferences: z
      .array(z.object({ category, channel, enabled: z.boolean() }).strict())
      .max(categoryKeys.length * channels.length)
      .optional(),
    /** Null turns quiet hours off; omitted leaves them as they are. */
    quietHours: quietHoursSchema.nullable().optional(),
  })
  .strict()
  .openapi("SaveNotificationSettings");
const label = z.string().trim().min(1).max(100);
const subscribeSchema = z
  .object({
    endpoint: z.url().max(2000),
    keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }),
    label,
  })
  .openapi("PushSubscribe");
const actSchema = z
  .object({
    token: z.string().min(1).max(100),
    action: z.string().regex(/^[a-z_]{1,40}$/),
  })
  .strict()
  .openapi("NotificationAct");
const actResultSchema = z
  .object({
    ok: z.boolean(),
    title: z.string().optional(),
    url: z.string().optional(),
    error: z.string().optional(),
  })
  .openapi("NotificationActResult");
const idParam = z.object({ id: z.uuid() });

/** Inbox, 我的帳號 › 通知 settings, push devices, and the token-only push action endpoint. */
export function registerNotificationRoutes({
  app,
  db,
  config,
  authenticateRequest,
}: RouteContext): void {
  const sendPush = createPushSender(config);
  const pushEnabled = pushPublicKey(config) !== null;
  async function viewer(c: Context): Promise<Viewer | null> {
    const auth = await authenticateRequest(c);
    return auth ? { userId: auth.user.id, isAdmin: hasAdminRole(auth) } : null;
  }
  // Per address and overall; the action token is the credential, this bounds guessing.
  const actPerClient = rateLimit("notification-act", 30, 10 * 60_000);
  const actOverall = rateLimit("notification-act-all", 600, 10 * 60_000);
  const tests = rateLimit("notification-test", 1, 30_000);
  // Deleting is the viewer's own data; this only bounds a runaway client.
  const deletes = rateLimit("notification-delete", 60, 60_000);

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/notifications",
      request: {
        query: z.object({
          category: category.optional(),
          before: z.uuid().optional(),
          unread: z.enum(["true"]).optional(),
        }),
      },
      responses: { 200: json(inboxSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const query = c.req.valid("query");
      const page = await listInbox(db, me, {
        category: query.category,
        before: query.before,
        unreadOnly: query.unread === "true",
      });
      if (!page) return c.json({ error: "invalid_cursor" }, 400);
      return c.json(page, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/notifications/unread-count",
      responses: { 200: json(unreadSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json({ unread: await unreadCount(db, me) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/read",
      request: { body: json(z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict()) },
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      await markRead(db, me, c.req.valid("json").ids);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/read-all",
      request: { body: json(z.object({ category: category.optional() }).strict()) },
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      await markAllRead(db, me, c.req.valid("json").category);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/notifications/read-count",
      request: { query: z.object({ category: category.optional() }) },
      responses: { 200: json(readCountSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json({ read: await readCount(db, me, c.req.valid("query").category) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/delete",
      description:
        "Deletes the caller's own notifications by ID (with their pending deliveries); IDs of other people's notifications are ignored.",
      request: { body: json(z.object({ ids: z.array(z.uuid()).min(1).max(100) }).strict()) },
      responses: { 200: json(deletedSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (await overLimit(db, deletes, me.userId)) return c.json({ error: "rate_limited" }, 429);
      const deleted = await deleteNotifications(db, me, c.req.valid("json").ids);
      return c.json({ deleted }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/clear-read",
      description: "Deletes every read notification the caller sees in the inbox.",
      request: { body: json(z.object({ category: category.optional() }).strict()) },
      responses: { 200: json(deletedSchema), 401: json(errorSchema), 429: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      if (await overLimit(db, deletes, me.userId)) return c.json({ error: "rate_limited" }, 429);
      const deleted = await deleteRead(db, me, c.req.valid("json").category);
      return c.json({ deleted }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/notification-preferences",
      responses: { 200: json(settingsSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      return c.json(await notificationSettings(db, config, me), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/api/v1/me/notification-preferences",
      request: { body: json(saveSettingsSchema) },
      responses: { 200: json(settingsSchema), 400: json(errorSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const input = c.req.valid("json");
      const result = await saveNotificationSettings(db, me, {
        preferences: input.preferences,
        quietHours: input.quietHours,
      });
      if (result !== "saved") return c.json({ error: result }, 400);
      return c.json(await notificationSettings(db, config, me), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/push-subscriptions",
      request: { body: json(subscribeSchema) },
      responses: {
        200: json(z.object({ id: z.uuid() }).openapi("PushSubscribed")),
        400: json(errorSchema),
        401: json(errorSchema),
        409: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!pushEnabled) return c.json({ error: "push_not_configured" }, 503);
      const input = c.req.valid("json");
      // The sign-in it belongs to, so a prompt this session asked for skips its own devices.
      const result = await registerPushSubscription(db, auth.user.id, {
        endpoint: input.endpoint,
        p256dh: input.keys.p256dh,
        auth: input.keys.auth,
        label: input.label,
        sessionId: auth.sessionId,
      });
      if (result === "invalid") return c.json({ error: "invalid_subscription" }, 400);
      if (result === "taken") return c.json({ error: "subscription_taken" }, 409);
      if (result === "too_many") return c.json({ error: "too_many_devices" }, 409);
      return c.json(result, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/me/push-subscriptions/{id}",
      request: { params: idParam, body: json(z.object({ label }).strict()) },
      responses: { 200: json(okSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const renamed = await renamePushSubscription(
        db,
        me.userId,
        c.req.valid("param").id,
        c.req.valid("json").label,
      );
      return renamed ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/me/push-subscriptions/{id}",
      request: { params: idParam },
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      // Removing a device that is already gone is done.
      await removePushSubscription(db, me.userId, c.req.valid("param").id);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/push-subscriptions/{id}/test",
      request: { params: idParam },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        429: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const me = await viewer(c);
      if (!me) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      if (await overLimit(db, tests, `${me.userId}:${id}`))
        return c.json({ error: "rate_limited" }, 429);
      const result = await sendTestPush(db, me.userId, id, sendPush, pushEnabled);
      if (result === "not_found") return c.json({ error: "not_found" }, 404);
      if (result === "unavailable") return c.json({ error: "push_unavailable" }, 503);
      return c.json({ ok: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/notifications/act",
      description:
        "A push notification's action button. Authorized only by the one-time token; cookies are ignored.",
      request: { body: json(actSchema) },
      responses: {
        200: json(actResultSchema),
        403: json(actResultSchema),
        409: json(actResultSchema),
        410: json(actResultSchema),
        429: json(actResultSchema),
      },
    }),
    async (c) => {
      const client =
        clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress ?? "direct";
      if ((await overLimit(db, actOverall, "all")) || (await overLimit(db, actPerClient, client)))
        return c.json({ ok: false, error: "rate_limited" }, 429);
      const result = await performAction(db, c.req.valid("json"));
      if (result.ok) return c.json(result, 200);
      return c.json(
        result,
        result.error === "gone" ? 410 : result.error === "forbidden" ? 403 : 409,
      );
    },
  );
}
