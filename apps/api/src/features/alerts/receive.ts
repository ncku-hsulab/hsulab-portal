import { createHash } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import { describeAlert } from "./copy.ts";
import { LISTED_ALERTS, systemAlert, type SystemAlertData } from "./topic.ts";
import { severityOf, type Alert, type Severity, type Webhook } from "./webhook.ts";

/**
 * Alertmanager webhook → 系統告警 notifications for administrators.
 *
 * Alertmanager repeats a group's alerts every `repeat_interval` and retries failed sends, so
 * each alert (by fingerprint) is remembered with the start time it fired at. A notification
 * goes out only for a transition: a fingerprint first seen firing (or firing again with a
 * newer start), and a firing one resolving. The state change and the notifications commit
 * together, so a retry after a failure notifies once, and a repeat notifies nobody.
 */

type Tx = Prisma.TransactionClient;
const sha = (value: string) => createHash("sha256").update(value).digest("hex");

/** Records the alert's state; true when this is a transition people should hear about. */
async function transition(tx: Tx, alert: Alert): Promise<boolean> {
  const startsAt = new Date(alert.startsAt);
  const alertname = alert.labels.alertname!.slice(0, 120);
  const fingerprint = alert.fingerprint;
  if (alert.status === "firing") {
    // Only a newer start re-fires: a late retry of an older firing never undoes a resolve.
    const refired = await tx.systemAlert.updateMany({
      where: { fingerprint, startsAt: { lt: startsAt } },
      data: { status: "FIRING", startsAt, endsAt: null, alertname },
    });
    if (refired.count) return true;
    const created = await tx.systemAlert.createMany({
      data: [{ fingerprint, status: "FIRING", startsAt, alertname }],
      skipDuplicates: true,
    });
    return created.count > 0;
  }
  const endsAt = alert.endsAt && Date.parse(alert.endsAt) > 0 ? new Date(alert.endsAt) : new Date();
  const resolved = await tx.systemAlert.updateMany({
    where: { fingerprint, status: "FIRING", startsAt },
    data: { status: "RESOLVED", endsAt },
  });
  if (resolved.count) return true;
  // Never seen firing (or already resolved): remember it so a stale firing retry stays quiet.
  await tx.systemAlert.createMany({
    data: [{ fingerprint, status: "RESOLVED", startsAt, endsAt, alertname }],
    skipDuplicates: true,
  });
  return false;
}

const rank: Record<Severity, number> = { warning: 1, critical: 2 };

function notificationData(
  status: "firing" | "resolved",
  alerts: Alert[],
  truncated: number,
): SystemAlertData {
  // Most severe first, then oldest, so the title names what matters most.
  const ordered = [...alerts].sort(
    (a, b) =>
      rank[severityOf(b)!] - rank[severityOf(a)!] ||
      Date.parse(a.startsAt) - Date.parse(b.startsAt),
  );
  return {
    status,
    severity: severityOf(ordered[0]!)!,
    count: ordered.length + truncated,
    alerts: ordered.slice(0, LISTED_ALERTS).map((alert) => ({
      ...describeAlert(alert),
      startsAt: alert.startsAt,
      endsAt:
        status === "resolved" && alert.endsAt && Date.parse(alert.endsAt) > 0 ? alert.endsAt : null,
    })),
  };
}

export type ReceiveResult = { received: number; ignored: number; notified: number };

export async function receiveAlerts(db: Pick<Db, "$transaction">, payload: Webhook) {
  const relevant = payload.alerts.filter((alert) => severityOf(alert) !== null);
  const result: ReceiveResult = {
    received: payload.alerts.length,
    ignored: payload.alerts.length - relevant.length,
    notified: 0,
  };
  if (!relevant.length) return result;
  // The group (Alertmanager's groupKey) is the notification's subject and push tag.
  const group = sha(payload.groupKey).slice(0, 32);
  result.notified = await db.$transaction(
    async (tx) => {
      const changed: Record<"firing" | "resolved", Alert[]> = { firing: [], resolved: [] };
      // One lock order for every request, so concurrent deliveries cannot deadlock.
      const ordered = [...relevant].sort((a, b) => a.fingerprint.localeCompare(b.fingerprint));
      for (const alert of ordered)
        if (await transition(tx, alert)) changed[alert.status].push(alert);
      if (!changed.firing.length && !changed.resolved.length) return 0;
      const recipients = await adminRecipients(tx);
      let sent = 0;
      for (const status of ["firing", "resolved"] as const) {
        const alerts = changed[status];
        if (!alerts.length) continue;
        // Alerts Alertmanager left out of a firing group are counted, never deduplicated.
        const truncated =
          status === "firing" && payload.status === "firing" ? payload.truncatedAlerts : 0;
        const transitions = alerts
          .map((alert) => `${alert.fingerprint}@${alert.startsAt}`)
          .sort()
          .join(",");
        sent += await notify(tx, systemAlert, {
          recipients,
          subject: { type: "alert_group", id: group },
          data: notificationData(status, alerts, truncated),
          dedupeKey: `alerts:${status}:${sha(`${group}|${transitions}`)}`,
        });
      }
      return sent;
    },
    { timeout: 15_000 },
  );
  return result;
}
