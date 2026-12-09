import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Fake-tool exercise of backup-job.sh and restore-migration.sh with and without HsuLab Connect.
// No cluster, database or NAS is contacted.
const root = mkdtempSync(join(tmpdir(), "hsulab-backup-connect-"));
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const fakeBin = join(root, "fake-bin");
mkdirSync(fakeBin);
const fake = (name, source) => writeFileSync(join(fakeBin, name), source, { mode: 0o700 });

// Shared fakes. pg_dump is called as: pg_dump -h HOST -U USER -d DB -Fc (user is $4, database $6).
fake("pg_dump", `#!/bin/sh
if [ "$4" = connect ] && [ "\${FAKE_CONNECT_DUMP:-ok}" = fail ]; then echo "fake dump failure" >&2; exit 1; fi
if [ "$4" = connect ] && [ "\${FAKE_CONNECT_DUMP:-ok}" = empty ]; then exit 0; fi
echo "fixture-dump-$2-$4-$6"
`);
fake("pg_isready", "#!/bin/sh\nexit 0\n");
fake("flock", "#!/bin/sh\nexit 0\n");
fake("pg_restore", "#!/bin/sh\necho fixture-contents\n");
fake("stat", '#!/bin/sh\nwc -c < "$3"\n');
fake("date", '#!/bin/sh\necho 20261201T000000Z\n');
// ssh keeps a copy of the transferred archive, so the test can list its contents.
fake("ssh", '#!/bin/sh\ncat > "$FIXTURE_ROOT/sent.cms"\nexit 0\n');
// openssl "encryption" is a passthrough so the archive is a readable tar.gz.
fake("openssl", '#!/bin/sh\nwhile [ "$#" -gt 0 ]; do if [ "$1" = -out ]; then shift; target=$1; fi; shift; done\ncat > "$target"\n');

const backupScript = join(root, "backup.sh");
writeFileSync(
  backupScript,
  readFileSync("deploy/k8s/backup-job.sh", "utf8")
    .replaceAll("/exports", `${root}/exports`)
    .replaceAll("/backup-target", `${root}/backup-target`),
);
mkdirSync(join(root, "exports"));
mkdirSync(join(root, "backup-target"));
writeFileSync(join(root, "backup-target/transfer-key"), "fixture-only");

const runBackup = (env) => {
  rmSync(join(root, "sent.cms"), { force: true });
  return spawnSync("bash", [backupScript, "hourly"], {
    encoding: "utf8",
    env: {
      PATH: `${fakeBin}:${process.env.PATH}`,
      FIXTURE_ROOT: root,
      WEB_DB_PASSWORD: "fixture",
      PORTAL_DB_PASSWORD: "fixture",
      BACKUP_USER: "fixture",
      BACKUP_HOST: "invalid.test",
      ...env,
    },
  });
};
const archiveNames = () => {
  const listing = execFileSync("tar", ["-tzf", join(root, "sent.cms")], { encoding: "utf8" });
  return listing.split("\n").filter(Boolean).map((name) => name.replace(/^\.\//, ""));
};

// 1. Without Connect: the connect dump is skipped with one clear line; the run is acknowledged.
let result = runBackup({});
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, /connect: database dump skipped \(CONNECT_DB_PASSWORD is not set\)/);
let names = archiveNames();
assert.ok(names.includes("web.dump") && names.includes("portal.dump"));
assert.ok(!names.includes("connect.dump"), "no connect.dump without the password");
assert.ok(names.includes("SHA256SUMS"));
// Umami's own database is dumped from the website instance by its superuser, every run.
assert.ok(names.includes("umami.dump"), "umami.dump in every archive");
assert.equal(
  execFileSync("tar", ["-xzOf", join(root, "sent.cms"), "./umami.dump"], { encoding: "utf8" }),
  "fixture-dump-web-postgres-hsulab_web-hsulab_umami\n",
);
assert.match(
  execFileSync("tar", ["-xzOf", join(root, "sent.cms"), "./SHA256SUMS"], { encoding: "utf8" }),
  /  umami\.dump$/m,
);

// 2. With Connect and a good dump: connect.dump is in the archive and listed in the checksums.
result = runBackup({ CONNECT_DB_PASSWORD: "fixture" });
assert.equal(result.status, 0, result.stderr);
assert.doesNotMatch(result.stdout, /skipped/);
names = archiveNames();
assert.ok(names.includes("connect.dump"), "connect.dump present with the password");

// 3. A failing connect dump still fails the run, and nothing is acknowledged.
result = runBackup({ CONNECT_DB_PASSWORD: "fixture", FAKE_CONNECT_DUMP: "fail" });
assert.notEqual(result.status, 0, "a failed connect dump must fail the run");
assert.equal(existsSync(join(root, "sent.cms")), false, "no transfer after a failed dump");

// 4. An empty connect dump still fails the run.
result = runBackup({ CONNECT_DB_PASSWORD: "fixture", FAKE_CONNECT_DUMP: "empty" });
assert.notEqual(result.status, 0, "an empty connect dump must fail the run");
assert.equal(existsSync(join(root, "sent.cms")), false);

// Restore: archives with and without connect.dump, through restore-migration.sh with fake kubectl.
const snapshot = join(root, "snapshot");
const data = join(root, "data");
for (const dir of [snapshot, data, join(data, "web"), join(data, "portal")]) mkdirSync(dir, { recursive: true });
const payload = join(root, "payload");
mkdirSync(payload);
writeFileSync(join(payload, "object"), "fixture-object");
const writeSnapshot = (withConnect) => {
  const dumps = ["web", "portal", ...(withConnect ? ["connect"] : [])];
  for (const name of dumps) writeFileSync(join(snapshot, `${name}.dump`), `fixture-${name}`);
  for (const name of ["web", "portal"]) {
    writeFileSync(join(snapshot, `${name}.counts`), "");
    execFileSync("tar", ["-cf", join(snapshot, `${name}-s3.tar`), "-C", payload, "."]);
  }
  writeFileSync(
    join(snapshot, "SHA256SUMS"),
    dumps.map((name) => `${sha(join(snapshot, `${name}.dump`))}  ${name}.dump\n`).join(""),
  );
};
const restoreScript = join(root, "restore.sh");
writeFileSync(
  restoreScript,
  readFileSync("deploy/k8s/restore-migration.sh", "utf8")
    .replaceAll("/opt/hsulab/migration-snapshot", snapshot)
    .replaceAll("/srv/hsulab-data", data),
);
const calls = join(root, "calls");
fake("kubectl", `#!/bin/sh
echo "kubectl $*" >> "$FIXTURE_ROOT/calls"
case "$*" in *"count(*)"*) echo 0;; esac
cat >/dev/null 2>&1 || true
`);
const runRestore = () => {
  rmSync(calls, { force: true });
  return spawnSync("bash", [restoreScript], {
    encoding: "utf8",
    env: { PATH: `${fakeBin}:${process.env.PATH}`, FIXTURE_ROOT: root },
  });
};

writeSnapshot(false);
result = runRestore();
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, /connect: connect\.dump is not in this archive; Connect database not restored/);
assert.ok(!readFileSync(calls, "utf8").includes("-U connect"), "no connect restore calls without connect.dump");

rmSync(snapshot, { recursive: true, force: true });
mkdirSync(snapshot);
writeSnapshot(true);
result = runRestore();
assert.equal(result.status, 0, result.stderr);
assert.match(result.stdout, /connect: restored from connect\.dump/);
assert.ok(readFileSync(calls, "utf8").includes("pg_restore --clean --if-exists --exit-on-error -U connect -d connect"), "connect restored");

// The CronJob env is optional, so a cluster without connect-runtime still starts the backup.
const cron = spawnSync(process.execPath, ["deploy/k8s/backup.mjs"], {
  encoding: "utf8",
  env: { ...process.env, BACKUP_IMAGE: `ghcr.io/ncku-hsulab/hsulab-backup@sha256:${"a".repeat(64)}` },
});
assert.equal(cron.status, 0, cron.stderr);
for (const item of JSON.parse(cron.stdout).items.filter((i) => i.kind === "CronJob")) {
  const env = item.spec.jobTemplate.spec.template.spec.containers[0].env;
  const password = env.find((e) => e.name === "CONNECT_DB_PASSWORD");
  assert.equal(password.valueFrom.secretKeyRef.name, "connect-runtime");
  assert.equal(password.valueFrom.secretKeyRef.optional, true);
}
// The recovery reads connect Secrets as optional, so a missing one is recorded, not fatal.
assert.match(readFileSync("deploy/k8s/backup-recovery.mjs", "utf8"), /name\.startsWith\("connect-"\)/);

rmSync(root, { recursive: true, force: true });
console.log("check-backup-connect: with and without Connect OK (dump skip, failure, restore); Umami dumped");
