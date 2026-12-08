import type { Db } from "../../lib/db.ts";
import { systemAlert, systemAlertData } from "./topic.ts";

/**
 * Alert groups still firing, for 管理總覽's 需要處理. Alertmanager's transitions arrive as 系統告警
 * notifications (one per group and transition) and a firing one is never marked read by its
 * resolution, so "unread" says nothing about whether the problem is still there. The latest
 * notification of each group decides: firing means it needs a look, resolved means it does not.
 */
export type ActiveAlert = {
  /** The alert group (the notification's subject id). */
  id: string;
  severity: "critical" | "warning";
  /** The first alert's title, most severe first; `count` says how many the group holds. */
  title: string;
  summary: string;
  count: number;
  /** When the earliest alert in the group started firing. */
  since: string;
};

export type AlertRow = { subjectId: string; data: unknown };

/** `rows` newest first. Malformed rows are skipped, never guessed at. */
export function activeAlertGroups(rows: readonly AlertRow[]): ActiveAlert[] {
  const decided = new Set<string>();
  const active: ActiveAlert[] = [];
  for (const row of rows) {
    if (decided.has(row.subjectId)) continue;
    decided.add(row.subjectId);
    const parsed = systemAlertData.safeParse(row.data);
    if (!parsed.success || parsed.data.status !== "firing") continue;
    const [first] = parsed.data.alerts;
    if (!first) continue;
    const since = parsed.data.alerts
      .map((alert) => alert.startsAt)
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0]!;
    active.push({
      id: row.subjectId,
      severity: parsed.data.severity,
      title: first.title,
      summary: first.summary,
      count: parsed.data.count,
      since,
    });
  }
  return active;
}

/**
 * The viewer's own copies of the alert notifications (admins receive every one), newest first.
 * A window of the latest `limit` rows: a group whose newest message is older than that is not
 * listed, which only matters if the alerts have been quiet for that many transitions.
 */
export async function listActiveAlerts(
  db: Db,
  userId: string,
  limit = 200,
): Promise<ActiveAlert[]> {
  const rows = await db.notification.findMany({
    where: { recipientId: userId, topic: systemAlert.key },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit,
    select: { subjectId: true, data: true },
  });
  return activeAlertGroups(rows);
}
