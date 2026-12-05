import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { publish } from "../../lib/realtime/events.ts";
import { adminOnlyTopic, catalog, renderStored } from "./catalog.ts";
import { visibleCategories, type Category } from "./topics.ts";

/** The signed-in person's inbox: their own rows, in categories they may still receive. */

const PAGE = 30;

export type Viewer = { userId: string; isAdmin: boolean };

/** Administrator-only topics in categories members also see (e.g. 新帳號等待啟用). */
const adminTopicKeys = [...catalog.values()]
  .filter((topic) => adminOnlyTopic(topic))
  .map((topic) => topic.key);

function scope(viewer: Viewer, category?: Category | undefined): Prisma.NotificationWhereInput {
  const visible = visibleCategories(viewer.isAdmin);
  return {
    recipientId: viewer.userId,
    archivedAt: null,
    category: { in: category ? visible.filter((key) => key === category) : visible },
    ...(viewer.isAdmin ? {} : { topic: { notIn: adminTopicKeys } }),
  };
}

export async function unreadCount(db: Db, viewer: Viewer): Promise<number> {
  return db.notification.count({ where: { ...scope(viewer), readAt: null } });
}

export async function listInbox(
  db: Db,
  viewer: Viewer,
  options: { category?: Category | undefined; before?: string | undefined; unreadOnly?: boolean },
) {
  const where = {
    ...scope(viewer, options.category),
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
 * Deletes the given rows (only the viewer's own); their deliveries and push action tokens go
 * with them (cascade), so a pending email or push for a deleted notification is not sent.
 */
export async function deleteNotifications(db: Db, viewer: Viewer, ids: readonly string[]) {
  const { count } = await db.notification.deleteMany({
    where: { id: { in: [...ids] }, recipientId: viewer.userId },
  });
  return changed(db, viewer, count);
}

/** Deletes every read notification the viewer can see in the inbox (optionally one category). */
export async function deleteRead(db: Db, viewer: Viewer, category?: Category | undefined) {
  const { count } = await db.notification.deleteMany({
    where: { ...scope(viewer, category), readAt: { not: null } },
  });
  return changed(db, viewer, count);
}

/** How many read notifications "清除已讀" would delete, so the confirmation can say so. */
export async function readCount(db: Db, viewer: Viewer, category?: Category | undefined) {
  return db.notification.count({ where: { ...scope(viewer, category), readAt: { not: null } } });
}
