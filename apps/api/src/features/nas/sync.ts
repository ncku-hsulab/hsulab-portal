import type { Db } from "../../lib/db.ts";
import type { Config } from "../../lib/config.ts";
import { applyNasAccount, nasUsername, recoverNasAccount, renameNasAccount } from "./accounts.ts";
import { nasConfigured, NasError, withDsm } from "./dsm.ts";
import { clearNasVault } from "./vault.ts";

/** Desired access is durable on User; failed or interrupted operations are retried by ownership. */
export async function reconcileNasUser(db: Db, config: Config, userId: string) {
  if (!config.NAS_SYNC_ENABLED || !nasConfigured(config)) return;
  // Commit the ownership reservation before any DSM create can survive a later rollback.
  const reserved = await db.$transaction(async (tx) => {
    const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`nas-account:${userId}`}, 0)) AS locked`;
    if (!lock?.locked) return false;
    await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
    const user = await tx.user.findUnique({ where: { id: userId } });
    if (!user?.nasAccessUpdatedAt) return false;
    if (await tx.nasAccount.findUnique({ where: { userId } })) return true;
    if (user.status !== "ACTIVE" || user.nasTier === null) return false;
    await tx.nasAccount.create({
      data: { userId, username: nasUsername(config, userId, user.username), tier: user.nasTier },
    });
    return true;
  });
  if (!reserved) return;
  await db.$transaction(
    async (tx) => {
      const [lock] = await tx.$queryRaw<{ locked: boolean }[]>`
      SELECT pg_try_advisory_xact_lock(hashtextextended(${`nas-account:${userId}`}, 0)) AS locked`;
      if (!lock?.locked) return;
      await tx.$queryRaw`SELECT id FROM "User" WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user?.nasAccessUpdatedAt) return;
      let account = await tx.nasAccount.findUnique({ where: { userId } });
      if (!account) return;
      const enabled = user.status === "ACTIVE" && user.nasTier !== null;
      const username = enabled
        ? nasUsername(config, userId, user.username, account.username)
        : account.username;
      const changed = user.updatedAt > account.updatedAt;
      if (
        account.status === "ERROR" &&
        !changed &&
        Date.now() - account.updatedAt.getTime() < 60_000
      )
        return;
      if (
        !changed &&
        account.username === username &&
        (!enabled || (account.tier === user.nasTier && account.nasUid !== null)) &&
        account.status === (enabled ? "ACTIVE" : "DISABLED")
      )
        return;
      account = await tx.nasAccount.update({
        where: { userId },
        data: {
          status: "APPLYING",
          version: { increment: 1 },
          ...(user.nasTier ? { tier: user.nasTier } : {}),
        },
      });
      let errorCode: string | null = null;
      try {
        let target = account;
        const nasUid = await withDsm(config, async (sid) => {
          const recovered = await recoverNasAccount(config, sid, target);
          if (recovered.username !== target.username || recovered.nasUid !== target.nasUid)
            account = await tx.nasAccount.update({
              where: { userId },
              data: { username: recovered.username, nasUid: recovered.nasUid },
            });
          target = await renameNasAccount(
            config,
            sid,
            recovered,
            enabled ? username : recovered.username,
          );
          // Preserve the verified rename even if a subsequent group update needs a retry.
          account = await tx.nasAccount.update({
            where: { userId },
            data: { username: target.username },
          });
          return applyNasAccount(config, sid, target, user.email, enabled);
        });
        await tx.nasAccount.update({
          where: { userId },
          data: { nasUid, status: enabled ? "ACTIVE" : "DISABLED", errorCode: null },
        });
        if (!enabled) await clearNasVault(tx, userId);
      } catch (error) {
        errorCode = error instanceof NasError ? error.message : "nas_invalid_response";
        if (!enabled && account.nasUid === null && errorCode === "nas_account_missing") {
          await tx.nasAccount.update({
            where: { userId },
            data: { status: "DISABLED", errorCode: null },
          });
          errorCode = null;
          await clearNasVault(tx, userId);
        } else {
          await tx.nasAccount.update({ where: { userId }, data: { status: "ERROR", errorCode } });
        }
      }
      await tx.auditEvent.create({
        data: {
          actorId: userId,
          action: "nas.sync",
          targetType: "user",
          targetId: userId,
          outcome: errorCode ? "failed" : "success",
          detail: { tier: user.nasTier, enabled, errorCode },
        },
      });
    },
    { timeout: 120_000 },
  );
}

/** Paginate all opted-in accounts; one slow NAS never creates overlapping loops or loses desired state. */
export function startNasSync(db: Db, config: Config) {
  if (!config.NAS_SYNC_ENABLED || !nasConfigured(config)) return;
  let running = false;
  let cursor: string | undefined;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const users = await db.user.findMany({
        where: { nasAccessUpdatedAt: { not: null } },
        orderBy: { id: "asc" },
        take: 20,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: { id: true },
      });
      for (const user of users) {
        try {
          await reconcileNasUser(db, config, user.id);
        } catch {
          process.stderr.write("NAS reconciliation unavailable.\n");
        }
      }
      cursor = users.length === 20 ? users.at(-1)!.id : undefined;
    } catch {
      process.stderr.write("NAS reconciliation unavailable.\n");
    } finally {
      running = false;
    }
  };
  setInterval(() => void run(), 15_000).unref();
  void run();
}
