import { randomUUID } from "node:crypto";
import type { Prisma } from "../../generated/prisma/client.ts";
import { publish } from "../../lib/realtime/events.ts";
import { nasSyncError } from "../notifications/catalog.ts";
import { itRecipients, notify } from "../notifications/notify.ts";

export const ALERT_AFTER_ATTEMPTS = 3;
export const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];
const MAX_BACKOFF_MS = Math.max(...RETRY_MS);
const TIMEOUT = "nas_timeout";

/**
 * One DSM sign-in serves the entire pass. Read committed results once after
 * retries, and on worker startup to recover from interrupted passes. The NAS
 * job holds its existing single-worker lock. No extra work in idle passes.
 */
export async function reconcileNasTimeout(tx: Prisma.TransactionClient) {
  // A coordination outage can let two replicas run the same job. Serialize
  // just this short read/update, never the DSM calls or account work.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext('nas-sync-timeout'))::text`;
  const rows = await tx.notification.findMany({
    where: {
      topic: nasSyncError.key,
      OR: [
        { subjectType: "nas_timeout", data: { path: ["status"], equals: "firing" } },
        // Pre-grouping alerts used the user's ID as their subject. Only active
        // legacy rows still have an error code, and they age out after 30 days.
        { subjectType: "nas_account", data: { path: ["errorCode"], equals: TIMEOUT } },
      ],
    },
    select: {
      id: true,
      recipientId: true,
      subjectType: true,
      subjectId: true,
      data: true,
      createdAt: true,
    },
  });
  const legacy = rows.filter((row) => row.subjectType === "nas_account");
  const open = rows.filter((row) => row.subjectType === "nas_timeout");
  const accounts = await tx.nasAccount.findMany({
    where: {
      OR: [
        { attempts: { gte: ALERT_AFTER_ATTEMPTS } },
        { userId: { in: legacy.map((row) => row.subjectId) } },
      ],
    },
    select: { userId: true, attempts: true, nextAttemptAt: true, verifiedAt: true },
  });
  const failures = accounts.filter((row) => row.attempts >= ALERT_AFTER_ATTEMPTS);
  const prior = new Set<string>();
  let peak = 0;
  for (const row of open) {
    const parsed = nasSyncError.data.safeParse(row.data);
    if (parsed.success && "pending" in parsed.data) {
      for (const id of parsed.data.pending) prior.add(id);
      peak = Math.max(peak, parsed.data.peak);
    }
  }
  // A different error on a later retry isn't recovery. Keep those accounts
  // pending until their retry counter is cleared or the account is removed.
  const pending = failures.filter((row) => prior.has(row.userId)).map((row) => row.userId);
  const candidates = failures.filter((row) => !prior.has(row.userId));
  // A failed routine refresh leaves the account ACTIVE with its previous error
  // code. Only the audit knows which retries timed out. Bound the indexed time
  // scan using the earliest outstanding retry minus the maximum backoff.
  if (candidates.length) {
    const earliest = candidates.reduce(
      (at, row) => Math.min(at, row.nextAttemptAt?.getTime() ?? 0),
      Date.now(),
    );
    const latest = await tx.auditEvent.findMany({
      where: {
        action: "nas.sync",
        outcome: "failed",
        actorId: { in: candidates.map((row) => row.userId) },
        createdAt: { gte: new Date(earliest - MAX_BACKOFF_MS - 60_000) },
      },
      orderBy: { createdAt: "desc" },
      distinct: ["actorId"],
      select: { actorId: true, detail: true },
    });
    for (const { actorId, detail } of latest)
      if (
        actorId &&
        detail &&
        typeof detail === "object" &&
        !Array.isArray(detail) &&
        detail.errorCode === TIMEOUT
      )
        pending.push(actorId);
  }
  pending.sort();
  peak = Math.max(peak, pending.length);
  const told = new Set<string>();
  const change = async (row: (typeof rows)[number], data: Prisma.InputJsonObject) => {
    await tx.notification.update({ where: { id: row.id }, data: { data } });
    told.add(row.recipientId);
  };
  const verified = new Map(accounts.map((row) => [row.userId, row.verifiedAt]));
  for (const row of legacy) {
    const at = verified.get(row.subjectId);
    if (at && at > row.createdAt) await change(row, { status: "resolved", peak: 1 });
  }

  const active = { errorCode: TIMEOUT, status: "firing", pending, peak } as const;
  const unchanged = pending.length === prior.size && pending.every((id) => prior.has(id));
  if (!unchanged)
    for (const row of open)
      await change(row, pending.length ? active : { status: "resolved", peak });

  // As with system alerts, preserve read/archive state and refresh the inbox
  // in place. A resolved incident creates neither a new row nor a delivery.
  if (told.size)
    await publish(tx, {
      kind: "notifications",
      audience: { userIds: [...told] },
      data: { type: "read" },
    });
  if (!pending.length) return;
  const incident = open[0]?.subjectId ?? randomUUID();
  const existing = new Set(open.map((row) => row.recipientId));
  const recipients = (await itRecipients(tx)).filter((id) => !existing.has(id));
  await notify(tx, nasSyncError, {
    recipients,
    subject: { type: "nas_timeout", id: incident },
    data: active,
    dedupeKey: `system.nas_sync_error:timeout:${incident}`,
  });
}
