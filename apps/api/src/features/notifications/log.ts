import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { catalog, itTopic, renderStored } from "./catalog.ts";
import type { Channel } from "./topics.ts";

/**
 * 通知紀錄: what was sent, to whom, on which channel, and how each channel ended. Rows are the
 * notifications themselves (archived ones included), so the log keeps what the inbox keeps:
 * 30 days (retention), never more. Administrators read everyone's; each person reads their own.
 */

const PAGE = 50;

export type LogResult = "delivered" | "failed" | "skipped" | "pending";

export type LogChannel = {
  channel: Channel;
  result: LogResult;
  /** A stable code (no_device, turned_off, it_off, archived, gave_up…), never provider text. */
  reason: string | null;
  /** When it was delivered (the inbox: when it was written). */
  at: string | null;
};

export type LogFilter = {
  /** Only one person's notifications (the viewer's own log always sets it). */
  recipientId?: string | undefined;
  topic?: string | undefined;
  /** Notifications that used this channel. */
  channel?: Channel | undefined;
  before?: string | undefined;
};

/** The topics a log may be filtered by: all of them, or without IT topics for others. */
export function logTopics(withIt: boolean) {
  return [...catalog.values()]
    .filter((topic) => withIt || !itTopic(topic))
    .map((topic) => ({ key: topic.key, label: topic.label }));
}

export function logWhere(filter: LogFilter): Prisma.NotificationWhereInput {
  return {
    ...(filter.recipientId ? { recipientId: filter.recipientId } : {}),
    ...(filter.topic ? { topic: filter.topic } : {}),
    ...(filter.channel === "inbox"
      ? { inbox: true }
      : filter.channel
        ? { deliveries: { some: { channel: filter.channel === "email" ? "EMAIL" : "PUSH" } } }
        : {}),
  };
}

const results = {
  PENDING: "pending",
  SENT: "delivered",
  SKIPPED: "skipped",
  FAILED: "failed",
} as const;

/** Newest first; null when the cursor is not a row this filter can see. */
export async function listNotificationLog(db: Db, filter: LogFilter) {
  const where = logWhere(filter);
  const cursor = filter.before
    ? await db.notification.findFirst({
        where: { ...where, id: filter.before },
        select: { id: true },
      })
    : null;
  if (filter.before && !cursor) return null;
  const rows = await db.notification.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: PAGE + 1,
    ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
    select: {
      id: true,
      topic: true,
      category: true,
      subjectType: true,
      subjectId: true,
      actorId: true,
      data: true,
      inbox: true,
      createdAt: true,
      recipient: {
        select: {
          id: true,
          username: true,
          displayName: true,
          notificationSettings: { select: { timeZone: true } },
        },
      },
      deliveries: { select: { channel: true, state: true, errorCode: true, sentAt: true } },
    },
  });
  const page = rows.slice(0, PAGE);
  const actorIds = [...new Set(page.flatMap((row) => (row.actorId ? [row.actorId] : [])))];
  const actors = new Map(
    (actorIds.length
      ? await db.user.findMany({
          where: { id: { in: actorIds } },
          select: { id: true, displayName: true },
        })
      : []
    ).map((actor) => [actor.id, actor.displayName]),
  );
  return {
    items: page.map((row) => {
      const rendered = renderStored(row, {
        actorName: (row.actorId && actors.get(row.actorId)) || null,
        timeZone: row.recipient.notificationSettings?.timeZone ?? "Asia/Taipei",
      });
      const channels: LogChannel[] = [
        row.inbox
          ? { channel: "inbox", result: "delivered", reason: null, at: row.createdAt.toISOString() }
          : { channel: "inbox", result: "skipped", reason: "turned_off", at: null },
      ];
      for (const channel of ["PUSH", "EMAIL"] as const) {
        const delivery = row.deliveries.find((item) => item.channel === channel);
        if (!delivery) continue;
        channels.push({
          channel: channel === "PUSH" ? "push" : "email",
          result: results[delivery.state],
          reason: delivery.errorCode,
          at: delivery.sentAt?.toISOString() ?? null,
        });
      }
      return {
        id: row.id,
        topic: row.topic,
        topicLabel: catalog.get(row.topic)?.label ?? row.topic,
        title: rendered?.title ?? row.topic,
        recipient: {
          id: row.recipient.id,
          username: row.recipient.username,
          displayName: row.recipient.displayName,
        },
        createdAt: row.createdAt.toISOString(),
        channels,
      };
    }),
    nextCursor: rows.length > PAGE ? page.at(-1)!.id : null,
  };
}
