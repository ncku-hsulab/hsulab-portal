import type { Db } from "../db.ts";

/**
 * Whether a sign-in has the app open: a realtime stream vouched for it recently. Streams open
 * only while a tab is visible, and every replica writes its streams' sessions once a minute
 * (EventHub.touchPresence), so three minutes allows for one missed write.
 */
export const PRESENCE_MS = 3 * 60_000;

export async function isLive(db: Db, sessionId: string, now = new Date()): Promise<boolean> {
  return (await liveSessions(db, [sessionId], now)).has(sessionId);
}

/** The sessions among `sessionIds` that hold a stream now. */
export async function liveSessions(
  db: Db,
  sessionIds: readonly string[],
  now = new Date(),
): Promise<Set<string>> {
  if (!sessionIds.length) return new Set();
  const rows = await db.session.findMany({
    where: {
      id: { in: [...sessionIds] },
      revokedAt: null,
      streamSeenAt: { gt: new Date(now.getTime() - PRESENCE_MS) },
    },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}
