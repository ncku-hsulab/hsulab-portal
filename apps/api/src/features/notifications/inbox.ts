import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { publish } from "../../lib/realtime/events.ts";
import { catalog, itTopic, renderStored } from "./catalog.ts";
import { visibleCategories, type Category } from "./topics.ts";

/** The signed-in person's inbox: their own rows, in categories they may still receive. */

const PAGE = 30;

/** `it`: an administrator with 「IT／基礎設施人員」 on, who receives IT notifications. */
export type Viewer = { userId: string; isAdmin: boolean; it: boolean };

/** The inbox (收件匣) or what the viewer archived (封存). */
export type InboxScope = "inbox" | "archived";

/** IT topics in categories members also see (e.g. 新帳號等待啟用). */
const itTopicKeys = [...catalog.values()]
  .filter((topic) => itTopic(topic))
  .map((topic) => topic.key);

function scope(
  viewer: Viewer,
  category?: Category | undefined,
  where: InboxScope = "inbox",
): Prisma.NotificationWhereInput {
  const visible = visibleCategories(viewer.it);
  return {
    recipientId: viewer.userId,
    // 封存 holds what the person archived, never rows that were not in the inbox at all.
    ...(where === "inbox" ? { archivedAt: null } : { archivedAt: { not: null }, inbox: true }),
    category: { in: category ? visible.filter((key) => key === category) : visible },
    ...(viewer.it ? {} : { topic: { notIn: itTopicKeys } }),
  };
}

export async function unreadCount(db: Db, viewer: Viewer): Promise<number> {
  return db.notification.count({ where: { ...scope(viewer), readAt: null } });
}

export async function listInbox(
  db: Db,
  viewer: Viewer,
  options: {
    category?: Category | undefined;
    before?: string | undefined;
    unreadOnly?: boolean;
    scope?: InboxScope | undefined;
  },
) {
  const where = {
    ...scope(viewer, options.category, options.scope),
    ...(options.unreadOnly ? { readAt: null } : {}),
  };
  const cursor = options.before
    ? await db.notification.findFirst({
        where: { id: options.before, recipientId: viewer.userId },
        select: { id: true },
      })
    : null;
  if (options.before && !cursor) return null;
  const [rows, unread, settings] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: PAGE + 1,
      ...(cursor ? { cursor: { id: cursor.id }, skip: 1 } : {}),
    }),
    unreadCount(db, viewer),
    db.notificationSettings.findUnique({ where: { userId: viewer.userId } }),
  ]);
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
  const timeZone = settings?.timeZone ?? "Asia/Taipei";
  return {
    items: page.flatMap((row) => {
      const rendered = renderStored(row, {
        actorName: (row.actorId && actors.get(row.actorId)) || null,
        timeZone,
      });
      if (!rendered) return [];
      return [
        {
          id: row.id,
          topic: row.topic,
          category: rendered.topic.category,
          title: rendered.title,
          body: rendered.body,
          url: row.url,
          createdAt: row.createdAt.toISOString(),
          readAt: row.readAt?.toISOString() ?? null,
          archivedAt: row.archivedAt?.toISOString() ?? null,
        },
      ];
    }),
    nextCursor: rows.length > PAGE ? page.at(-1)!.id : null,
    unread,
  };
}

/** Marks the given rows (only the viewer's own) as read. */
/** The viewer's other tabs and devices refresh the badge and inbox (after commit). */
async function changed(db: Db, viewer: Viewer, count: number) {
  if (count)
    await publish(db, {
      kind: "notifications",
      audience: { userIds: [viewer.userId] },
      data: { type: "read" },
    });
  return count;
}

/** Marks the given rows (only the viewer's own) as read. */
export async function markRead(db: Db, viewer: Viewer, ids: readonly string[]) {
  const { count } = await db.notification.updateMany({
    where: { id: { in: [...ids] }, recipientId: viewer.userId, readAt: null },
    data: { readAt: new Date() },
  });
  await changed(db, viewer, count);
}

export async function markAllRead(db: Db, viewer: Viewer, category?: Category | undefined) {
  const { count } = await db.notification.updateMany({
    where: { ...scope(viewer, category), readAt: null },
    data: { readAt: new Date() },
  });
  await changed(db, viewer, count);
}

/**
 * Archives the given rows (only the viewer's own, still in the inbox): out of the inbox into
 * 封存, reversible with unarchiveNotifications. Their email or push that has not gone out yet is
 * not sent (as when they were deleted before); the 通知紀錄 says so.
 */
export async function archiveNotifications(db: Db, viewer: Viewer, ids: readonly string[]) {
  return archiveWhere(db, viewer, {
    id: { in: [...ids] },
    recipientId: viewer.userId,
    archivedAt: null,
  });
}

/** Archives every read notification the viewer sees in the inbox (optionally one category). */
export async function archiveRead(db: Db, viewer: Viewer, category?: Category | undefined) {
  return archiveWhere(db, viewer, { ...scope(viewer, category), readAt: { not: null } });
}

async function archiveWhere(db: Db, viewer: Viewer, where: Prisma.NotificationWhereInput) {
  const count = await db.$transaction(async (tx) => {
    const rows = await tx.notification.findMany({ where, select: { id: true } });
    if (!rows.length) return 0;
    const ids = rows.map((row) => row.id);
    const archived = await tx.notification.updateMany({
      where: { id: { in: ids }, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    await tx.notificationDelivery.updateMany({
      where: { notificationId: { in: ids }, state: "PENDING" },
      data: { state: "SKIPPED", errorCode: "archived" },
    });
    return archived.count;
  });
  return changed(db, viewer, count);
}

/** Moves archived rows (only the viewer's own) back to the inbox. */
export async function unarchiveNotifications(db: Db, viewer: Viewer, ids: readonly string[]) {
  const { count } = await db.notification.updateMany({
    where: {
      id: { in: [...ids] },
      recipientId: viewer.userId,
      inbox: true,
      archivedAt: { not: null },
    },
    data: { archivedAt: null },
  });
  return changed(db, viewer, count);
}

/** How many read notifications 「封存已讀」 would archive, so the confirmation can say so. */
export async function readCount(db: Db, viewer: Viewer, category?: Category | undefined) {
  return db.notification.count({ where: { ...scope(viewer, category), readAt: { not: null } } });
}
