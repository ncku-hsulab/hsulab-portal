import { randomUUID } from "node:crypto";
import type { NasDeletion } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { nasDeletionError } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import {
  deleteOwnedNasAccount,
  removeHomeBackup,
  type DeletionProgress,
  type DeletionResult,
} from "./deletion.ts";
import { nasConfigured, NasError, type DsmSession } from "./dsm.ts";

/*
 * The durable half of deleting a member: `NasDeletion` rows written in the same transaction
 * that deletes the Portal user. The NAS job works them off after reconciliation, one lease per
 * row, so the Portal deletion never waits for DSM. Failures retry with back-off and reach
 * administrators after ALERT_AFTER_ATTEMPTS in a row; a File Station move still running is not
 * a failure.
 */

/** Deleted members' home folders stay in the backup folder this long (the lab's 30 days). */
export const BACKUP_KEEP_MS = 30 * 24 * 60 * 60_000;
const ALERT_AFTER_ATTEMPTS = 3;
/** Longer than one pass's File Station wait plus the DSM calls around it. */
const LEASE_MS = 10 * 60_000;
const PENDING_RECHECK_MS = 60_000;
const RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

/** What the job should do with a row now; pure, so the rules are unit-testable. */
export function planNasDeletion(
  row: Pick<
    NasDeletion,
    "doneAt" | "backupPath" | "backupRemovedAt" | "notBefore" | "nextAttemptAt" | "leaseUntil"
  >,
  now: Date,
): "delete" | "remove-backup" | "none" {
  if (row.leaseUntil && row.leaseUntil > now) return "none";
  if (row.nextAttemptAt > now) return "none";
  if (!row.doneAt) return row.notBefore > now ? "none" : "delete";
  if (
    row.backupPath &&
    !row.backupRemovedAt &&
    now.getTime() - row.doneAt.getTime() >= BACKUP_KEEP_MS
  )
    return "remove-backup";
  return "none";
}

async function claim(db: Db, row: NasDeletion, now: Date) {
  const token = randomUUID();
  const { count } = await db.nasDeletion.updateMany({
    where: {
      id: row.id,
      OR: [{ leaseUntil: null }, { leaseUntil: { lte: now } }],
      nextAttemptAt: { lte: now },
    },
    data: { leaseToken: token, leaseUntil: new Date(now.getTime() + LEASE_MS) },
  });
  return count === 1 ? token : null;
}

const errorCodeOf = (error: unknown) =>
  error instanceof NasError ? error.message : "nas_invalid_response";

async function settle(
  db: Db,
  row: NasDeletion,
  token: string,
  phase: "delete" | "remove-backup",
  outcome: DeletionResult | { kind: "removed" } | { kind: "failed"; errorCode: string },
) {
  await db.$transaction(async (tx) => {
    const now = new Date();
    const release = { leaseToken: null, leaseUntil: null };
    const mine = { id: row.id, leaseToken: token };
    if (outcome.kind === "pending") {
      await tx.nasDeletion.updateMany({
        where: mine,
        data: { ...release, nextAttemptAt: new Date(now.getTime() + PENDING_RECHECK_MS) },
      });
      return;
    }
    const audit = (action: string, result: string, detail: Record<string, unknown>) =>
      tx.auditEvent.create({
        data: {
          actorId: row.requestedById,
          action,
          targetType: "user",
          targetId: row.userId,
          outcome: result,
          detail: { username: row.username, ...detail },
        },
      });
    if (outcome.kind === "failed") {
      const attempts = row.attempts + 1;
      const written = await tx.nasDeletion.updateMany({
        where: mine,
        data: {
          ...release,
          errorCode: outcome.errorCode,
          attempts,
          nextAttemptAt: new Date(
            now.getTime() + RETRY_MS[Math.min(attempts, RETRY_MS.length) - 1]!,
          ),
        },
      });
      if (written.count !== 1) return;
      await audit(phase === "delete" ? "nas.account_delete" : "nas.home_backup_remove", "failed", {
        errorCode: outcome.errorCode,
      });
      if (attempts >= ALERT_AFTER_ATTEMPTS)
        await notify(tx, nasDeletionError, {
          recipients: await adminRecipients(tx),
          subject: { type: "nas_deletion", id: row.id },
          data: { username: row.username, errorCode: outcome.errorCode },
          dedupeKey: `system.nas_deletion_error:${row.id}:${phase}`,
        });
      return;
    }
    if (outcome.kind === "removed") {
      const written = await tx.nasDeletion.updateMany({
        where: mine,
        data: { ...release, backupRemovedAt: now, errorCode: null, attempts: 0 },
      });
      if (written.count === 1)
        await audit("nas.home_backup_remove", "success", { backupPath: row.backupPath });
      return;
    }
    const written = await tx.nasDeletion.updateMany({
      where: mine,
      data: {
        ...release,
        doneAt: now,
        outcome: outcome.kind,
        backupPath: outcome.backupPath,
        backupTaskId: null,
        errorCode: null,
        attempts: 0,
        nextAttemptAt: now,
      },
    });
    if (written.count === 1)
      await audit("nas.account_delete", "success", {
        result: outcome.kind,
        nasUid: row.nasUid,
        backupPath: outcome.backupPath,
        backupRemoveAfter: outcome.backupPath
          ? new Date(now.getTime() + BACKUP_KEEP_MS).toISOString()
          : null,
      });
  });
}

async function work(
  db: Db,
  config: Config,
  row: NasDeletion,
  token: string,
  phase: "delete" | "remove-backup",
  dsm: () => Promise<DsmSession>,
) {
  let outcome: Parameters<typeof settle>[4];
  try {
    if (phase === "delete") {
      // Progress lands only while this pass still holds the lease.
      const save = async (progress: DeletionProgress) => {
        const { count } = await db.nasDeletion.updateMany({
          where: { id: row.id, leaseToken: token },
          data: progress,
        });
        if (count !== 1) throw new NasError("nas_lease_lost");
        Object.assign(row, progress);
      };
      outcome = await deleteOwnedNasAccount(config, await dsm(), row, save);
    } else {
      const removed = await removeHomeBackup(config, await dsm(), row.backupPath!);
      outcome = removed === "removed" ? { kind: "removed" } : { kind: "pending" };
    }
  } catch (error) {
    outcome = { kind: "failed", errorCode: errorCodeOf(error) };
  }
  await settle(db, row, token, phase, outcome);
}

/** Works off every due deletion and expired backup; `dsm` shares the pass's DSM sign-in. */
export async function processNasDeletions(db: Db, config: Config, dsm: () => Promise<DsmSession>) {
  if (!config.NAS_SYNC_ENABLED || !nasConfigured(config)) return;
  const now = new Date();
  const due = await db.nasDeletion.findMany({
    where: {
      nextAttemptAt: { lte: now },
      OR: [
        { doneAt: null, notBefore: { lte: now } },
        {
          backupPath: { not: null },
          backupRemovedAt: null,
          doneAt: { lte: new Date(now.getTime() - BACKUP_KEEP_MS) },
        },
      ],
    },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
  for (const row of due) {
    const phase = planNasDeletion(row, now);
    if (phase === "none") continue;
    const token = await claim(db, row, now);
    if (token) await work(db, config, row, token, phase, dsm);
  }
}
