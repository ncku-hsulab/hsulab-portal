import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

// Only synthetic data in newly created containers/volumes; never read application env files.
const portal = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const website = resolve(portal, "../website");
assert.ok(readFileSync(join(website, "package.json")));
const settings = parseEnv(readFileSync(join(portal, "deploy/nas/settings.env.example"), "utf8"));
const root = mkdtempSync(join(tmpdir(), "hsulab-restore-check-"));
const prefix = `hsulab-restore-check-${randomUUID().slice(0, 8)}`;
const credentials = [randomBytes(32).toString("hex"), randomBytes(32).toString("hex")];
const envFile = join(root, "credentials.env");
writeFileSync(
  envFile,
  `POSTGRES_PASSWORD=${credentials[0]}\nAWS_ACCESS_KEY_ID=restore-check\nAWS_SECRET_ACCESS_KEY=${credentials[1]}\nAWS_DEFAULT_REGION=us-east-1\nRUSTFS_ACCESS_KEY=restore-check\nRUSTFS_SECRET_KEY=${credentials[1]}\nRUSTFS_CONSOLE_ENABLE=false\nRUSTFS_VOLUMES=/data\n`,
  { mode: 0o600 },
);
const report = {
  startedAt: new Date().toISOString(),
  runtime: { bun: process.versions.bun, nodeCompatibility: process.version },
  images: {},
  checks: [],
  passed: false,
};
const containers = [];
const volumes = [];
let networkCreated = false;
const started = Date.now();
const redact = (text) =>
  credentials.reduce((safe, secret) => safe.replaceAll(secret, "[redacted]"), text);
function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    maxBuffer: 16 * 1024 * 1024,
    timeout: 120_000,
    ...options,
  });
  assert.equal(
    result.status,
    0,
    redact(`${command}: ${result.error?.message ?? ""} ${result.stderr?.toString() ?? ""}`),
  );
  return result.stdout;
}
const docker = (...args) => run("docker", args);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function ready(check) {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      check();
      return;
    } catch {
      await sleep(1000);
    }
  }
  check();
}
function container(name, args) {
  docker("create", "--name", name, "--label", `hsulab.restore-check=${prefix}`, ...args);
  containers.push(name);
  docker("start", name);
}
function volume(name) {
  docker("volume", "create", "--label", `hsulab.restore-check=${prefix}`, name);
  volumes.push(name);
}
const pg = `${prefix}-postgres`;
const sql = (database, text) =>
  run(
    "docker",
    ["exec", "-i", pg, "psql", "-U", "postgres", "-d", database, "-v", "ON_ERROR_STOP=1", "-At"],
    { input: text },
  )
    .toString()
    .trim();
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
let failure;
try {
  const endpoint =
    process.env.DOCKER_HOST ??
    docker("context", "inspect", "--format", "{{.Endpoints.docker.Host}}").toString().trim();
  assert.ok(
    endpoint.startsWith("unix://"),
    "Restore rehearsal requires a local Unix Docker socket",
  );
  for (const key of ["POSTGRES_IMAGE", "RUSTFS_IMAGE", "AWS_CLI_IMAGE"]) {
    assert.ok(settings[key]);
    const inspected = spawnSync("docker", ["image", "inspect", settings[key]]);
    if (inspected.status !== 0) {
      console.log(`Fetching approved rehearsal image: ${key}`);
      docker("pull", settings[key]);
    }
    report.images[key] = JSON.parse(docker("image", "inspect", settings[key]).toString())[0].Id;
    settings[key] = report.images[key];
  }
  docker("network", "create", "--internal", "--label", `hsulab.restore-check=${prefix}`, prefix);
  networkCreated = true;
  volume(`${prefix}-postgres-data`);
  container(pg, [
    "--network",
    "bridge",
    "--publish",
    "127.0.0.1::5432",
    "--env-file",
    envFile,
    "--mount",
    `type=volume,source=${prefix}-postgres-data,target=/var/lib/postgresql/data`,
    settings.POSTGRES_IMAGE,
  ]);
  await ready(() => docker("exec", pg, "pg_isready", "-U", "postgres"));
  const port = docker("port", pg, "5432/tcp").toString().trim();
  assert.match(port, /^127\.0\.0\.1:\d+$/);
  for (const [project, cwd, fixture, query] of [
    [
      "portal",
      portal,
      `INSERT INTO "User" (id, username, email, "displayName", status, "emailVerifiedAt", "updatedAt") VALUES ('00000000-0000-4000-8000-000000000001', 'restore-check', 'restore-check@hsulab.test', '還原測試', 'ACTIVE', now(), now());
       INSERT INTO "Role" (id, key, label) VALUES ('00000000-0000-4000-8000-000000000002', 'restore-check', 'Restore check');
       INSERT INTO "UserRole" ("userId", "roleId") VALUES ('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002');
       INSERT INTO "PasskeyCredential" (id, "userId", "credentialId", "publicKey", counter, transports, "deviceType", "backedUp") VALUES ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'restore-test-only', decode('00ff0123456789', 'hex'), 42, ARRAY['internal'], 'singleDevice', false);`,
      `SELECT u."displayName", u.status, r.key, encode(p."publicKey", 'hex'), p.counter FROM "User" u JOIN "UserRole" ur ON ur."userId"=u.id JOIN "Role" r ON r.id=ur."roleId" JOIN "PasskeyCredential" p ON p."userId"=u.id;`,
    ],
    [
      "website",
      website,
      `INSERT INTO "Member" (id, "displayName", "updatedAt") VALUES ('restore-check-member', '還原測試', now());
       INSERT INTO "Post" (id, kind, slug, title, body, "updatedAt") VALUES ('restore-check-post', 'BLOG', 'restore-check', 'Restore check', '中文備份與還原', now());
       INSERT INTO "PostAuthor" (id, "postId", position, "memberId") VALUES ('restore-check-author', 'restore-check-post', 1, 'restore-check-member');
       INSERT INTO "Member" (id, "displayName", "centralIssuer", "centralSubject", "notificationEmail", "notificationEmailObservedAt", "updatedAt") VALUES ('restore-check-recipient', '通知還原測試', 'https://restore-check.invalid', 'restore-check-subject', 'private@hsulab.test', '2026-10-02T01:00:00Z', now());
       INSERT INTO "Booking" (id, "requestKey", "requesterId", "recipientId", purpose, "startsAt", "endsAt", "timeZone", "expiresAt", "icsUid", "updatedAt") VALUES ('restore-check-booking', 'restore-check-request', 'restore-check-member', 'restore-check-recipient', '通知測試', '2026-10-05T01:00:00Z', '2026-10-05T02:00:00Z', 'Asia/Taipei', '2026-10-04T01:00:00Z', 'restore-check-ics', now());
       INSERT INTO "NotificationOutbox" (id, "bookingId", "recipientId", kind, "dedupeKey", "createdAt", "readAt", "sentAt") VALUES
         ('restore-check-read', 'restore-check-booking', 'restore-check-recipient', 'REQUESTED', 'restore-check-read-key', '2026-10-02T01:00:00Z', '2026-10-02T02:00:00Z', NULL),
         ('restore-check-unread', 'restore-check-booking', 'restore-check-member', 'CONFIRMED', 'restore-check-unread-key', '2026-10-02T01:00:00Z', NULL, '2026-10-02T03:00:00Z');
       INSERT INTO "Booking" (id, "requestKey", "requesterId", "recipientId", purpose, "startsAt", "endsAt", "timeZone", "expiresAt", status, "icsUid", "updatedAt") VALUES ('restore-check-expired', 'restore-check-expired-request', 'restore-check-member', 'restore-check-recipient', '逾期還原測試', '2026-10-05T01:00:00Z', '2026-10-05T02:00:00Z', 'Asia/Taipei', '2026-10-01T01:00:00Z', 'EXPIRED', 'restore-check-expired-ics', now());
       INSERT INTO "NotificationOutbox" (id, "bookingId", "recipientId", kind, "dedupeKey") VALUES
         ('restore-check-expired-notice-a', 'restore-check-expired', 'restore-check-member', 'EXPIRED', 'restore-check-expired-a'),
         ('restore-check-expired-notice-b', 'restore-check-expired', 'restore-check-recipient', 'EXPIRED', 'restore-check-expired-b');`,
      `SELECT m."displayName", p.body, p.status, a.position FROM "Member" m JOIN "PostAuthor" a ON a."memberId"=m.id JOIN "Post" p ON p.id=a."postId";
       SELECT n.id, n."recipientId", n.kind, n."dedupeKey", n."createdAt", n."readAt", n."sentAt", b.purpose FROM "NotificationOutbox" n JOIN "Booking" b ON b.id=n."bookingId" ORDER BY n.id;
       SELECT "centralIssuer", "centralSubject", "notificationEmail", "notificationEmailObservedAt" FROM "Member" WHERE id='restore-check-recipient';
       SELECT status, "confirmedAt", "canceledAt" FROM "Booking" WHERE id='restore-check-expired';`,
    ],
  ]) {
    const source = `restore_${project}_source`;
    const target = `restore_${project}_target`;
    sql("postgres", `CREATE DATABASE ${source}; CREATE DATABASE ${target};`);
    const databaseUrl = `postgresql://postgres:${credentials[0]}@${port}/${source}`;
    run("bunx", ["--no-install", "prisma", "migrate", "deploy"], {
      cwd,
      env: { ...process.env, DATABASE_URL: databaseUrl },
    });
    sql(source, fixture);
    const expected = sql(source, query);
    assert.ok(expected.includes("還原測試"));
    const migrations = sql(
      source,
      'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL;',
    );
    const dump = docker("exec", pg, "pg_dump", "-U", "postgres", "-d", source, "-Fc");
    writeFileSync(join(root, `${project}.dump`), dump, { mode: 0o600 });
    run("docker", ["exec", "-i", pg, "pg_restore", "--list"], { input: dump });
    run(
      "docker",
      [
        "exec",
        "-i",
        pg,
        "pg_restore",
        "-U",
        "postgres",
        "-d",
        target,
        "--exit-on-error",
        "--single-transaction",
      ],
      { input: dump },
    );
    assert.equal(sql(target, query), expected);
    assert.equal(
      sql(target, 'SELECT count(*) FROM "_prisma_migrations" WHERE finished_at IS NOT NULL;'),
      migrations,
    );
    // Foreign keys must survive, not just the visible strings.
    assert.equal(
      sql(target, "SELECT count(*) FROM pg_constraint WHERE contype='f';"),
      sql(source, "SELECT count(*) FROM pg_constraint WHERE contype='f';"),
    );
    report.checks.push({
      project,
      migrations: Number(migrations),
      dumpBytes: dump.length,
      sha256: hash(dump),
      restored: true,
      ...(project === "website" && {
        notificationReadStateRestored: true,
        notificationEmailRestored: true,
        bookingExpiryRestored: true,
      }),
    });
    console.log(
      `${project}: migrations, UTF-8 records, relations and custom-format restore passed`,
    );
  }

  const s3Source = `${prefix}-s3-source`;
  const s3Target = `${prefix}-s3-target`;
  volume(`${prefix}-s3-source-data`);
  volume(`${prefix}-s3-target-data`);
  const cli = (args, mounts = [], entrypoint = "aws") =>
    docker(
      "run",
      "--rm",
      "--network",
      prefix,
      "--env-file",
      envFile,
      ...mounts,
      "--entrypoint",
      entrypoint,
      entrypoint === "aws" ? settings.AWS_CLI_IMAGE : settings.POSTGRES_IMAGE,
      ...args,
    );
  cli(
    ["10001:10001", "/data"],
    ["--mount", `type=volume,source=${prefix}-s3-source-data,target=/data`],
    "chown",
  );
  container(s3Source, [
    "--network",
    prefix,
    "--env-file",
    envFile,
    "--mount",
    `type=volume,source=${prefix}-s3-source-data,target=/data`,
    settings.RUSTFS_IMAGE,
  ]);
  const bucket = "hsulab-restore-check";
  await ready(() =>
    cli([
      "--endpoint-url",
      `http://${s3Source}:9000`,
      "s3api",
      "create-bucket",
      "--bucket",
      bucket,
    ]),
  );
  const bytes = Buffer.from(Array.from({ length: 8192 }, (_, index) => index % 256));
  const probe = join(root, "probe.bin");
  writeFileSync(probe, bytes, { mode: 0o600 });
  cli(
    [
      "--endpoint-url",
      `http://${s3Source}:9000`,
      "s3api",
      "put-object",
      "--bucket",
      bucket,
      "--key",
      "restore/probe.bin",
      "--body",
      "/probe.bin",
    ],
    ["--mount", `type=bind,source=${probe},target=/probe.bin,readonly`],
  );
  docker("stop", s3Source);
  cli(
    ["-C", "/source", "-cf", "/backup/s3.tar", "s3"],
    [
      "--mount",
      `type=volume,source=${prefix}-s3-source-data,target=/source/s3,readonly`,
      "--mount",
      `type=bind,source=${root},target=/backup`,
    ],
    "tar",
  );
  cli(
    ["-C", "/restore", "-xf", "/backup/s3.tar"],
    [
      "--mount",
      `type=volume,source=${prefix}-s3-target-data,target=/restore/s3`,
      "--mount",
      `type=bind,source=${root},target=/backup,readonly`,
    ],
    "tar",
  );
  container(s3Target, [
    "--network",
    prefix,
    "--env-file",
    envFile,
    "--mount",
    `type=volume,source=${prefix}-s3-target-data,target=/data`,
    settings.RUSTFS_IMAGE,
  ]);
  for (const restarted of [false, true]) {
    if (restarted) docker("restart", s3Target);
    await ready(() =>
      cli([
        "--endpoint-url",
        `http://${s3Target}:9000`,
        "s3api",
        "head-bucket",
        "--bucket",
        bucket,
      ]),
    );
    cli(
      [
        "--endpoint-url",
        `http://${s3Target}:9000`,
        "s3api",
        "get-object",
        "--bucket",
        bucket,
        "--key",
        "restore/probe.bin",
        "/check/restored.bin",
      ],
      ["--mount", `type=bind,source=${root},target=/check`],
    );
    assert.deepEqual(readFileSync(join(root, "restored.bin")), bytes);
  }
  const unsigned = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "--network",
      prefix,
      "--entrypoint",
      "aws",
      settings.AWS_CLI_IMAGE,
      "--no-sign-request",
      "--endpoint-url",
      `http://${s3Target}:9000`,
      "s3api",
      "get-object",
      "--bucket",
      bucket,
      "--key",
      "restore/probe.bin",
      "/tmp/unsigned.bin",
    ],
    { timeout: 30_000 },
  );
  assert.notEqual(unsigned.status, 0);
  assert.match(unsigned.stderr.toString(), /AccessDenied|Forbidden|403/);
  report.checks.push({
    project: "s3",
    objectBytes: bytes.length,
    sha256: hash(bytes),
    archiveSha256: hash(readFileSync(join(root, "s3.tar"))),
    restored: true,
    restartPersisted: true,
    unsignedDenied: true,
  });
  report.passed = true;
  console.log(
    "S3: stopped-storage archive, restore, byte integrity, restart persistence and private access passed",
  );
} catch (error) {
  failure = error;
} finally {
  const cleanupErrors = [];
  for (const name of containers.reverse()) {
    if (spawnSync("docker", ["rm", "--force", name]).status !== 0) cleanupErrors.push(name);
  }
  for (const name of volumes.reverse()) {
    if (spawnSync("docker", ["volume", "rm", name]).status !== 0) cleanupErrors.push(name);
  }
  if (networkCreated && spawnSync("docker", ["network", "rm", prefix]).status !== 0)
    cleanupErrors.push(prefix);
  rmSync(envFile, { force: true });
  report.cleanupErrors = cleanupErrors;
  report.finishedAt = new Date().toISOString();
  report.elapsedMs = Date.now() - started;
  report.passed &&= !failure && cleanupErrors.length === 0;
  if (failure) report.error = redact(failure.message);
  writeFileSync(join(root, "report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  console.log(`Rehearsal report: ${join(root, "report.json")}`);
  if (failure || cleanupErrors.length) {
    console.error(redact(failure?.message ?? `Cleanup failed: ${cleanupErrors.join(", ")}`));
    process.exitCode = 1;
  }
}
