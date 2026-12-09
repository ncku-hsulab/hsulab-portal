import { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { mailConfigured } from "./channels.ts";
import type { Viewer } from "./inbox.ts";
import { savedPreferences, toChannelEnum } from "./notify.ts";
import { isTimeZone, type QuietHours } from "./schedule.ts";
import {
  categories,
  channelEnabled,
  channels,
  isCategory,
  visibleCategories,
  type Channel,
} from "./topics.ts";
import { isPushEndpoint, pushPublicKey, type PushSender } from "./web-push.ts";

/** 我的帳號 › 通知: the category × channel matrix, quiet hours and push devices. */

export const MAX_DEVICES = 10;

export async function notificationSettings(db: Db, config: Config, viewer: Viewer) {
  const visible = visibleCategories(viewer.it);
  const [saved, settings, user, devices] = await Promise.all([
    Promise.all(visible.map((category) => savedPreferences(db, [viewer.userId], category))),
    db.notificationSettings.findUnique({ where: { userId: viewer.userId } }),
    db.user.findUnique({
      where: { id: viewer.userId },
      select: { emailVerifiedAt: true, itNotifications: true },
    }),
    db.pushSubscription.findMany({
      where: { userId: viewer.userId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        endpoint: true,
        label: true,
        createdAt: true,
        lastSuccessAt: true,
        failures: true,
      },
    }),
  ]);
  return {
    categories: visible.map((category, index) => {
      const mine = saved[index]!.get(viewer.userId) ?? {};
      const info = categories[category];
      const required = [...(info.required ?? [])];
      const unavailable = [...(info.unavailable ?? [])];
      return {
        category,
        label: info.label,
        hint: info.hint,
        required,
        unavailable,
        channels: Object.fromEntries(
          channels.map((channel) => [channel, channelEnabled(category, channel, mine)]),
        ) as Record<Channel, boolean>,
      };
    }),
    // 「IT／基礎設施人員」: offered to administrators; the stored switch is shown as it is.
    it: { available: viewer.isAdmin, enabled: Boolean(user?.itNotifications) },
    quietHours:
      settings?.quietStart != null && settings.quietEnd != null
        ? { start: settings.quietStart, end: settings.quietEnd, timeZone: settings.timeZone }
        : null,
    email: { available: mailConfigured(config), verified: Boolean(user?.emailVerifiedAt) },
    push: { publicKey: pushPublicKey(config) },
    devices: devices.map((device) => ({
      id: device.id,
      endpoint: device.endpoint,
      label: device.label,
      createdAt: device.createdAt.toISOString(),
      lastSuccessAt: device.lastSuccessAt?.toISOString() ?? null,
      failing: device.failures > 0,
    })),
  };
}

export type PreferenceChange = { category: string; channel: Channel; enabled: boolean };

/**
 * Saves switches and, when given, quiet hours (null turns them off). Nothing is saved when
 * any part is invalid: a category the viewer cannot receive, turning off a required channel,
 * or turning on one the category never uses.
 */
export async function saveNotificationSettings(
  db: Db,
  viewer: Viewer,
  input: {
    preferences?: readonly PreferenceChange[] | undefined;
    quietHours?: QuietHours | null | undefined;
    /** 「IT／基礎設施人員」; administrators only. */
    it?: boolean | undefined;
  },
): Promise<
  | "saved"
  | "invalid_category"
  | "required_channel"
  | "unavailable_channel"
  | "invalid_quiet_hours"
  | "it_admin_only"
> {
  if (input.it !== undefined && !viewer.isAdmin) return "it_admin_only";
  // The categories the viewer will see once this save applies.
  const visible = visibleCategories(input.it ?? viewer.it);
  for (const change of input.preferences ?? []) {
    if (!isCategory(change.category) || !visible.includes(change.category))
      return "invalid_category";
    if (!change.enabled && categories[change.category].required?.includes(change.channel))
      return "required_channel";
    if (change.enabled && categories[change.category].unavailable?.includes(change.channel))
      return "unavailable_channel";
  }
  const quiet = input.quietHours;
  if (
    quiet &&
    (![quiet.start, quiet.end].every(
      (minute) => Number.isInteger(minute) && minute >= 0 && minute < 1440 && minute % 15 === 0,
    ) ||
      quiet.start === quiet.end ||
      !isTimeZone(quiet.timeZone))
  )
    return "invalid_quiet_hours";
  await db.$transaction(async (tx) => {
    if (input.it !== undefined) {
      const before = await tx.user.findUnique({
        where: { id: viewer.userId },
        select: { itNotifications: true },
      });
      if (before && before.itNotifications !== input.it) {
        await tx.user.update({
          where: { id: viewer.userId },
          data: { itNotifications: input.it },
        });
        await tx.auditEvent.create({
          data: {
            actorId: viewer.userId,
            action: "account.it_notifications",
            targetType: "user",
            targetId: viewer.userId,
            outcome: "success",
            detail: { enabled: input.it },
          },
        });
      }
    }
    for (const change of input.preferences ?? []) {
      const key = {
        userId: viewer.userId,
        category: change.category,
        channel: toChannelEnum[change.channel],
      };
      await tx.notificationPreference.upsert({
        where: { userId_category_channel: key },
        create: { ...key, enabled: change.enabled },
        update: { enabled: change.enabled },
      });
    }
    if (quiet !== undefined) {
      const data = quiet
        ? { quietStart: quiet.start, quietEnd: quiet.end, timeZone: quiet.timeZone }
        : { quietStart: null, quietEnd: null };
      await tx.notificationSettings.upsert({
        where: { userId: viewer.userId },
        create: { userId: viewer.userId, ...data },
        update: data,
      });
    }
  });
  return "saved";
}

/** Single line, no control characters, at most 100 characters. */
export const cleanLabel = (label: string) =>
  label
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim()
    .slice(0, 100);

/**
 * A browser that signs out stops getting the account's pushes: the subscriptions its sign-ins
 * registered are forgotten (the browser keeps its own, and signing in again registers it anew).
 * Otherwise a shared computer would keep showing the last person's notifications, and the next
 * person could not register it (an endpoint belongs to one account).
 */
export async function forgetPushDevices(
  tx: Pick<Prisma.TransactionClient, "pushSubscription">,
  sessionIds: readonly string[],
): Promise<void> {
  if (sessionIds.length)
    await tx.pushSubscription.deleteMany({ where: { sessionId: { in: [...sessionIds] } } });
}

/**
 * Registers this browser for push. An endpoint belongs to the account that registered it;
 * another account presenting the same endpoint is refused rather than taking it over.
 */
export async function registerPushSubscription(
  db: Db,
  userId: string,
  input: { endpoint: string; p256dh: string; auth: string; label: string; sessionId?: string },
): Promise<{ id: string } | "invalid" | "taken" | "too_many"> {
  if (
    input.endpoint.length > 2000 ||
    !isPushEndpoint(input.endpoint) ||
    !/^[A-Za-z0-9_-]{80,120}$/.test(input.p256dh) ||
    !/^[A-Za-z0-9_-]{16,40}$/.test(input.auth)
  )
    return "invalid";
  const label = cleanLabel(input.label) || "瀏覽器";
  try {
    return await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      const existing = await tx.pushSubscription.findUnique({
        where: { endpoint: input.endpoint },
        select: { id: true, userId: true },
      });
      if (existing && existing.userId !== userId) return "taken" as const;
      if (existing) {
        await tx.pushSubscription.update({
          where: { id: existing.id },
          data: {
            p256dh: input.p256dh,
            auth: input.auth,
            failures: 0,
            ...(input.sessionId && { sessionId: input.sessionId }),
          },
        });
        return { id: existing.id };
      }
      if ((await tx.pushSubscription.count({ where: { userId } })) >= MAX_DEVICES)
        return "too_many" as const;
      const created = await tx.pushSubscription.create({
        data: {
          userId,
          endpoint: input.endpoint,
          p256dh: input.p256dh,
          auth: input.auth,
          label,
          sessionId: input.sessionId ?? null,
        },
        select: { id: true },
      });
      return created;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
      return "taken";
    throw error;
  }
}

export async function renamePushSubscription(
  db: Db,
  userId: string,
  id: string,
  label: string,
): Promise<boolean> {
  const clean = cleanLabel(label);
  if (!clean) return false;
  const changed = await db.pushSubscription.updateMany({
    where: { id, userId },
    data: { label: clean },
  });
  return changed.count === 1;
}

export async function removePushSubscription(db: Db, userId: string, id: string) {
  const removed = await db.pushSubscription.deleteMany({ where: { id, userId } });
  return removed.count === 1;
}

/** Sends a test push to one of the viewer's own devices right away (not queued). */
export async function sendTestPush(
  db: Db,
  userId: string,
  id: string,
  sendPush: PushSender,
  enabled: boolean,
): Promise<"sent" | "not_found" | "unavailable"> {
  const device = await db.pushSubscription.findFirst({ where: { id, userId } });
  if (!device) return "not_found";
  if (!enabled) return "unavailable";
  const result = await sendPush(device, {
    title: "測試通知",
    body: `${device.label} 可以收到單一入口的推播。`,
    url: "/account/notifications",
    tag: `test:${device.id}`,
  });
  if (result === "gone") {
    await db.pushSubscription.deleteMany({ where: { id: device.id } });
    return "not_found";
  }
  await db.pushSubscription.update({
    where: { id: device.id },
    data:
      result === "sent"
        ? { lastSuccessAt: new Date(), failures: 0 }
        : { failures: { increment: 1 } },
  });
  return result === "sent" ? "sent" : "unavailable";
}
