import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { NasDeletion } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import { assertOwnership, listOwnedNasAccounts, renamedCandidate } from "./accounts.ts";
import { dsmRequest, dsmUser, NasError, type DsmSession } from "./dsm.ts";

/*
 * Deleting a deleted member's DSM account (2026-12-08). The only DSM deletion Portal makes, and
 * only of an account `assertOwnership` proves Portal created for that member. Its home folder
 * is first moved (File Station CopyMove, remove_src) into NAS_DELETED_HOMES_FOLDER, an
 * administrators-only folder; the deletion job removes that copy 30 days later. Nothing else in
 * DSM is touched: no other account, group, shared folder or ACL.
 */

export type DeletionRow = Pick<
  NasDeletion,
  "userId" | "username" | "nasUid" | "backupPath" | "backupTaskId" | "deleteSentAt" | "createdAt"
>;
/** Progress saved as it happens, so a retry continues instead of starting over. */
export type DeletionProgress = Partial<
  Pick<NasDeletion, "backupPath" | "backupTaskId" | "deleteSentAt" | "nasUid">
>;
export type DeletionResult =
  | { kind: "deleted" | "absent"; backupPath: string | null }
  /** A File Station task is still running; check again later (not a failure). */
  | { kind: "pending" };

/** How long one pass waits for a File Station task before leaving it running. */
const TASK_WAIT_MS = 4 * 60_000;
const TASK_POLL_MS = 2_000;

const day = (at: Date) => at.toISOString().slice(0, 10).replaceAll("-", "");
/** `<folder>/<nas username>-<yyyymmdd>`: one folder per deleted account, dated by the request. */
export const backupFolderFor = (base: string, username: string, requestedAt: Date) =>
  `${base}/${username}-${day(requestedAt)}`;
/** A backup folder this job made, and nothing else, is what the 30-day removal may delete. */
export function isBackupFolder(base: string, path: string): boolean {
  const prefix = `${base}/`;
  return (
    path.startsWith(prefix) &&
    /^hsu_[a-z0-9]{1,17}_[a-f0-9]{8}-\d{8}$/.test(path.slice(prefix.length))
  );
}
export const homeFolderOf = (username: string) => `/homes/${username}`;

function backupBase(config: Config): string {
  if (!config.NAS_DELETED_HOMES_FOLDER) throw new NasError("nas_backup_folder_not_configured");
  return config.NAS_DELETED_HOMES_FOLDER;
}

/** The owned DSM account for a deleted binding, following a lost rename; null when gone. */
async function findOwned(config: Config, sid: DsmSession, row: DeletionRow) {
  const account = { userId: row.userId, username: row.username, nasUid: row.nasUid };
  let remote;
  try {
    remote = await dsmUser(config, sid, row.username);
  } catch (error) {
    if (!(error instanceof NasError) || error.message !== "nas_api_3106") throw error;
    const owned = await listOwnedNasAccounts(config, sid, account);
    if (owned.length === 0) return null;
    const candidate = renamedCandidate(account, owned);
    remote = await dsmUser(config, sid, candidate.name);
    if (remote.uid !== candidate.uid) throw new NasError("nas_account_not_owned");
  }
  assertOwnership(config, { ...account, username: remote.name }, remote);
  return remote;
}

const listSchema = z.object({
  files: z.array(z.object({ code: z.number().optional(), isdir: z.boolean().optional() })),
});
/** Whether a File Station path exists (408: no such file or directory). */
export async function pathExists(config: Config, sid: DsmSession, path: string) {
  try {
    const { files } = listSchema.parse(
      await dsmRequest(config, "SYNO.FileStation.List", "getinfo", { path }, sid),
    );
    return files.length === 1 && files[0]!.code === undefined;
  } catch (error) {
    if (error instanceof NasError && error.message === "nas_api_408") return false;
    throw error;
  }
}

/** Polls a File Station task; false while it still runs, null when DSM no longer knows it. */
async function waitForTask(
  config: Config,
  sid: DsmSession,
  api: "SYNO.FileStation.CopyMove" | "SYNO.FileStation.Delete",
  taskid: string,
  waitMs: number,
): Promise<boolean | null> {
  const deadline = Date.now() + waitMs;
  for (;;) {
    let status;
    try {
      status = z
        .object({ finished: z.boolean() })
        .parse(await dsmRequest(config, api, "status", { taskid }, sid));
    } catch (error) {
      if (error instanceof NasError && error.message === "nas_api_599") return null;
      throw error;
    }
    if (status.finished) return true;
    if (Date.now() >= deadline) return false;
    await delay(TASK_POLL_MS);
  }
}

const taskSchema = z.object({ taskid: z.string().min(1).max(200) });

/**
 * One pass of a member's NAS deletion: disable, move the home folder into the backup folder,
 * re-check ownership, delete. Every step is safe to repeat; `save` records progress first.
 */
export async function deleteOwnedNasAccount(
  config: Config,
  sid: DsmSession,
  row: DeletionRow,
  save: (progress: DeletionProgress) => Promise<void>,
  waitMs = TASK_WAIT_MS,
): Promise<DeletionResult> {
  const base = backupBase(config);
  const remote = await findOwned(config, sid, row);
  // Gone: deleted by an earlier pass whose result was lost, or by hand in DSM. Either way
  // there is nothing of ours left to delete; a backup made earlier is kept as recorded.
  if (!remote) return { kind: "absent", backupPath: row.backupPath };
  if (row.nasUid === null) await save({ nasUid: remote.uid });
  // Nobody signs in or writes to the home folder while it moves.
  if (remote.expired === "normal")
    await dsmRequest(config, "SYNO.Core.User", "set", { name: remote.name, expired: "now" }, sid);

  const home = homeFolderOf(remote.name);
  const backupPath = row.backupPath ?? backupFolderFor(base, remote.name, row.createdAt);
  if (!row.backupPath) await save({ backupPath });
  let taskid = row.backupTaskId;
  if (taskid) {
    const finished = await waitForTask(config, sid, "SYNO.FileStation.CopyMove", taskid, waitMs);
    if (finished === false) return { kind: "pending" };
    taskid = null;
    await save({ backupTaskId: null });
  }
  if (await pathExists(config, sid, home)) {
    if (!(await pathExists(config, sid, backupPath))) {
      const slash = backupPath.lastIndexOf("/");
      await dsmRequest(
        config,
        "SYNO.FileStation.CreateFolder",
        "create",
        {
          folder_path: backupPath.slice(0, slash),
          name: backupPath.slice(slash + 1),
          force_parent: true,
        },
        sid,
      );
    }
    // overwrite: a move interrupted earlier left a partial copy; the source is authoritative.
    taskid = taskSchema.parse(
      await dsmRequest(
        config,
        "SYNO.FileStation.CopyMove",
        "start",
        { path: home, dest_folder_path: backupPath, overwrite: true, remove_src: true },
        sid,
      ),
    ).taskid;
    await save({ backupTaskId: taskid });
    const finished = await waitForTask(config, sid, "SYNO.FileStation.CopyMove", taskid, waitMs);
    if (finished === false) return { kind: "pending" };
    await save({ backupTaskId: null });
    if (await pathExists(config, sid, home)) throw new NasError("nas_backup_incomplete");
    if (!(await pathExists(config, sid, `${backupPath}/${remote.name}`)))
      throw new NasError("nas_backup_missing");
  }

  // Ownership again right before the only destructive DSM call.
  const current = await dsmUser(config, sid, remote.name);
  assertOwnership(
    config,
    { userId: row.userId, username: remote.name, nasUid: remote.uid },
    current,
  );
  await save({ deleteSentAt: new Date() });
  await dsmRequest(config, "SYNO.Core.User", "delete", { name: [remote.name] }, sid);
  try {
    await dsmUser(config, sid, remote.name);
  } catch (error) {
    if (error instanceof NasError && error.message === "nas_api_3106")
      return {
        kind: "deleted",
        backupPath: (await pathExists(config, sid, backupPath)) ? backupPath : null,
      };
    throw error;
  }
  throw new NasError("nas_delete_verification_failed");
}

/** Deletes one backup folder this job made; "pending" while File Station is still at it. */
export async function removeHomeBackup(
  config: Config,
  sid: DsmSession,
  path: string,
  waitMs = TASK_WAIT_MS,
): Promise<"removed" | "pending"> {
  if (!isBackupFolder(backupBase(config), path)) throw new NasError("nas_backup_path_refused");
  if (!(await pathExists(config, sid, path))) return "removed";
  const { taskid } = taskSchema.parse(
    await dsmRequest(config, "SYNO.FileStation.Delete", "start", { path, recursive: true }, sid),
  );
  const finished = await waitForTask(config, sid, "SYNO.FileStation.Delete", taskid, waitMs);
  if (finished === false) return "pending";
  if (await pathExists(config, sid, path)) throw new NasError("nas_backup_remove_failed");
  return "removed";
}
