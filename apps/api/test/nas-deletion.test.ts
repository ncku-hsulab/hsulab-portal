import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { nasMarker, nasUsername } from "../src/features/nas/accounts.ts";
import { BACKUP_KEEP_MS, planNasDeletion } from "../src/features/nas/deletion-job.ts";
import {
  backupFolderFor,
  deleteOwnedNasAccount,
  isBackupFolder,
  removeHomeBackup,
  type DeletionProgress,
  type DeletionRow,
} from "../src/features/nas/deletion.ts";
import { withDsm } from "../src/features/nas/dsm.ts";
import { readConfig } from "../src/lib/config.ts";
import { startFakeDsm, type FakeDsm } from "./fake-dsm.ts";

const BASE = "/admin/portal-deleted-homes";

async function setup(
  t: { after: (fn: () => Promise<void>) => void },
  folder: string | null = BASE,
) {
  const dsm = await startFakeDsm();
  t.after(async () => {
    await dsm.close();
    assert.deepEqual(dsm.unexpected, [], "no unmodelled DSM operation");
  });
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "https://portal.hsulab.net",
    OTP_SECRET: "x".repeat(32),
    NAS_SYNC_ENABLED: "true",
    ...dsm.env,
    ...(folder ? { NAS_DELETED_HOMES_FOLDER: folder } : {}),
  });
  const userId = randomUUID();
  const username = nasUsername(config, userId, "leaver");
  const row: DeletionRow = {
    userId,
    username,
    nasUid: 1100,
    backupPath: null,
    backupTaskId: null,
    deleteSentAt: null,
    createdAt: new Date("2026-12-08T03:00:00Z"),
  };
  const saved: DeletionProgress[] = [];
  const save = async (progress: DeletionProgress) => {
    saved.push(progress);
    Object.assign(row, progress);
  };
  const owned = (name = username) =>
    dsm.users.set(name, {
      name,
      uid: 1100,
      description: nasMarker(config, userId),
      expired: "normal",
    });
  const run = (waitMs = 0) =>
    withDsm(config, (sid) => deleteOwnedNasAccount(config, sid, row, save, waitMs));
  return { dsm, config, row, saved, owned, run, username, userId };
}

const others = (dsm: FakeDsm, name: string) => {
  dsm.users.set("hsu_lab", { name: "hsu_lab", uid: 1024, description: "", expired: "normal" });
  dsm.folders.add("/homes/hsu_lab");
  dsm.folders.add("/homes/hsu_lab/thesis");
  return () => {
    assert.ok(dsm.users.has("hsu_lab"), "another account is never touched");
    assert.ok(dsm.folders.has("/homes/hsu_lab/thesis"), "another home is never touched");
    assert.ok(!dsm.calls.some((call) => call.params.name?.includes("hsu_lab")), name);
  };
};

test("backup folders are dated per account and only those may be removed", () => {
  const at = new Date("2026-12-08T23:30:00Z");
  assert.equal(
    backupFolderFor(BASE, "hsu_leaver_0011aabb", at),
    `${BASE}/hsu_leaver_0011aabb-20261208`,
  );
  assert.ok(isBackupFolder(BASE, `${BASE}/hsu_leaver_0011aabb-20261208`));
  for (const path of [
    BASE,
    `${BASE}/../homes`,
    `${BASE}/hsu_leaver_0011aabb-20261208/nested`,
    `${BASE}/someone-20261208`,
    "/admin/other/hsu_leaver_0011aabb-20261208",
    `${BASE}x/hsu_leaver_0011aabb-20261208`,
  ])
    assert.equal(isBackupFolder(BASE, path), false, path);
});

test("the job plans deletion, waits out a lease and removes the backup after 30 days", () => {
  const now = new Date("2026-12-08T00:00:00Z");
  const row = {
    doneAt: null,
    backupPath: null,
    backupRemovedAt: null,
    notBefore: now,
    nextAttemptAt: now,
    leaseUntil: null,
  };
  assert.equal(planNasDeletion(row, now), "delete");
  assert.equal(planNasDeletion({ ...row, notBefore: new Date(now.getTime() + 1) }, now), "none");
  assert.equal(planNasDeletion({ ...row, leaseUntil: new Date(now.getTime() + 1) }, now), "none");
  assert.equal(
    planNasDeletion({ ...row, nextAttemptAt: new Date(now.getTime() + 1) }, now),
    "none",
  );
  const done = { ...row, doneAt: now, backupPath: `${BASE}/x-20261208` };
  assert.equal(planNasDeletion(done, new Date(now.getTime() + BACKUP_KEEP_MS - 1)), "none");
  assert.equal(planNasDeletion(done, new Date(now.getTime() + BACKUP_KEEP_MS)), "remove-backup");
  assert.equal(
    planNasDeletion({ ...done, backupRemovedAt: now }, new Date(now.getTime() + BACKUP_KEEP_MS)),
    "none",
  );
  assert.equal(
    planNasDeletion({ ...done, backupPath: null }, new Date(now.getTime() + BACKUP_KEEP_MS)),
    "none",
  );
});

test("an owned account is disabled, its home moved to the backup folder, then deleted", async (t) => {
  const { dsm, row, owned, run, username } = await setup(t);
  const untouched = others(dsm, "only the owned account is named");
  owned();
  dsm.folders.add(`/homes/${username}`);
  dsm.folders.add(`/homes/${username}/paper.tex`);
  const result = await run();
  const backup = `${BASE}/${username}-20261208`;
  assert.deepEqual(result, { kind: "deleted", backupPath: backup });
  assert.ok(!dsm.users.has(username));
  assert.ok(dsm.folders.has(`${backup}/${username}/paper.tex`), "home kept in the backup");
  assert.ok(!dsm.folders.has(`/homes/${username}`));
  assert.deepEqual(dsm.writes(), [
    "SYNO.Core.User.set",
    "SYNO.FileStation.CreateFolder.create",
    "SYNO.FileStation.CopyMove.start",
    "SYNO.Core.User.delete",
  ]);
  const move = dsm.calls.find((call) => call.api === "SYNO.FileStation.CopyMove")!;
  assert.equal(move.params.remove_src, "true");
  assert.equal(move.params.dest_folder_path, backup);
  const removal = dsm.calls.find((call) => call.method === "delete")!;
  assert.equal(removal.params.name, JSON.stringify([username]));
  assert.ok(row.deleteSentAt, "the delete is recorded before it is sent");
  untouched();
});

test("an account without a home folder is deleted with no backup", async (t) => {
  const { dsm, owned, run, username } = await setup(t);
  owned();
  assert.deepEqual(await run(), { kind: "deleted", backupPath: null });
  assert.deepEqual(dsm.writes(), ["SYNO.Core.User.set", "SYNO.Core.User.delete"]);
  assert.ok(!dsm.users.has(username));
});

test("an account Portal cannot prove it owns is never changed", async (t) => {
  const { dsm, owned, run, username } = await setup(t);
  owned();
  dsm.users.get(username)!.description = "made by hand";
  dsm.folders.add(`/homes/${username}`);
  await assert.rejects(run(), { message: "nas_account_not_owned" });
  assert.deepEqual(dsm.writes(), []);
  assert.ok(dsm.users.has(username) && dsm.folders.has(`/homes/${username}`));
});

test("a different UID under the same name is not ours", async (t) => {
  const { dsm, owned, run, username } = await setup(t);
  owned();
  dsm.users.get(username)!.uid = 4242;
  await assert.rejects(run(), { message: "nas_account_not_owned" });
  assert.deepEqual(dsm.writes(), []);
});

test("an account already gone is settled as absent without writes", async (t) => {
  const { dsm, run } = await setup(t);
  const untouched = others(dsm, "absent touches nothing");
  assert.deepEqual(await run(), { kind: "absent", backupPath: null });
  assert.deepEqual(dsm.writes(), []);
  untouched();
});

test("a renamed account is found by its marker and UID", async (t) => {
  const { dsm, owned, run, username } = await setup(t);
  const renamed = `hsu_renamed_${username.slice(-8)}`;
  owned(renamed);
  assert.deepEqual(await run(), { kind: "deleted", backupPath: null });
  assert.ok(!dsm.users.has(renamed));
});

test("a long move is left running and picked up on the next pass", async (t) => {
  const { dsm, row, owned, run, username } = await setup(t);
  owned();
  dsm.folders.add(`/homes/${username}`);
  dsm.state.taskPolls = 3;
  assert.deepEqual(await run(), { kind: "pending" });
  assert.ok(row.backupTaskId, "the running task is remembered");
  assert.ok(dsm.users.has(username), "not deleted while the move runs");
  assert.deepEqual(await run(), { kind: "pending" });
  const result = await run();
  assert.equal(result.kind, "deleted");
  assert.equal(
    dsm.calls.filter((call) => call.api === "SYNO.FileStation.CopyMove" && call.method === "start")
      .length,
    1,
    "one move, polled until it finished",
  );
});

test("without a backup folder nothing is deleted", async (t) => {
  const { dsm, owned, run } = await setup(t, null);
  owned();
  await assert.rejects(run(), { message: "nas_backup_folder_not_configured" });
  assert.deepEqual(dsm.writes(), []);
});

test("backup removal deletes only a backup folder this job made", async (t) => {
  const { dsm, config, username } = await setup(t);
  const backup = `${BASE}/${username}-20261108`;
  dsm.folders.add(backup);
  dsm.folders.add(`${backup}/${username}/paper.tex`);
  dsm.folders.add(`${BASE}/keep`);
  await withDsm(config, async (sid) => {
    await assert.rejects(removeHomeBackup(config, sid, `${BASE}/keep`, 0), {
      message: "nas_backup_path_refused",
    });
    await assert.rejects(removeHomeBackup(config, sid, `/homes/${username}`, 0), {
      message: "nas_backup_path_refused",
    });
    assert.equal(await removeHomeBackup(config, sid, backup, 0), "removed");
    assert.equal(await removeHomeBackup(config, sid, backup, 0), "removed", "idempotent");
  });
  assert.ok(!dsm.folders.has(`${backup}/${username}/paper.tex`));
  assert.ok(dsm.folders.has(`${BASE}/keep`));
  assert.deepEqual(dsm.writes(), ["SYNO.FileStation.Delete.start"]);
});

test("the backup folder setting refuses the homes share and share roots", () => {
  const base = {
    DATABASE_URL: "postgresql://x/y",
    PUBLIC_ORIGIN: "https://portal.hsulab.net",
    OTP_SECRET: "x".repeat(32),
  };
  for (const value of ["/homes/x", "/home/x", "/admin", "/admin/../homes", "admin/x", "/admin/x/"])
    assert.throws(() => readConfig({ ...base, NAS_DELETED_HOMES_FOLDER: value }), value);
  assert.equal(
    readConfig({ ...base, NAS_DELETED_HOMES_FOLDER: BASE }).NAS_DELETED_HOMES_FOLDER,
    BASE,
  );
});
