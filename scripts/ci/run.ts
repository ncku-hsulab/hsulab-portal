// The one local and CI entry point for Portal (AGENTS.md: CI 推送前本機必須先綠). It starts throwaway
// Postgres and object-storage containers on free ports (CI_PG_PORT / CI_S3_PORT to pin them), migrates a
// template database once and gives every step its own copy, then runs the steps of steps.ts in parallel.
// `bun run ci`, or `mise run ci`.
//
// - CI_JOBS=<n>: steps at once (default: the CPU count). CI_JOBS=1 runs them one by one.
// - CI_ONLY=<text>: only the steps whose name contains it (a local aid; CI runs all).
// - CI_FAIL_FAST=1: start no new step after a failure. By default every step runs, so one run shows
//   every failure.
// - CI_VERBOSE=1: print every step's output, not only failing ones (GitHub Actions always does, folded).
//
// A step's output is buffered and printed when it ends, so parallel steps never interleave; each step's
// log is also kept in a file under the run's log directory until the run ends.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkTestPort, freePort } from "../../apps/api/test/support/free-port.ts";
import { CI_STEPS, type CiStep, validateSteps } from "./steps.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PG_USER = "portal";
const PG_PASSWORD = "ci-only-password";
/** Migrated once; every step's database is a copy (CREATE DATABASE … TEMPLATE), not a second migration. */
const TEMPLATE_DB = "portal_ci_template";
/** What a step without databases gets: it does not exist, so a step that reaches for a database fails. */
const NO_DB = "portal_ci_no_database_test";
const RUSTFS_KEY = "ci-icon-access-key";
const RUSTFS_SECRET = "ci-icon-secret-key-only-not-production";
const run_id = `${process.pid}-${Date.now().toString(36)}`;
const github = process.env.GITHUB_ACTIONS === "true";
const verbose = github || process.env.CI_VERBOSE === "1";

function docker(args: string[], input?: string): { ok: boolean; out: string } {
  const result = spawnSync("docker", args, { encoding: "utf8", input });
  return { ok: result.status === 0, out: `${result.stdout}${result.stderr}`.trim() };
}

async function waitUntil(label: string, ready: () => Promise<boolean> | boolean, seconds = 120) {
  const deadline = Date.now() + seconds * 1000;
  while (Date.now() < deadline) {
    if (await ready()) return;
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new Error(`${label} did not become ready within ${seconds}s`);
}

/** The vectors come from the public protocol repository: an explicit path, or the checkout beside Portal. */
function vectorsDir(): string {
  if (process.env.HSULAB_CONNECT_VECTORS) return process.env.HSULAB_CONNECT_VECTORS;
  for (const candidate of [
    resolve(root, "hsulab-connect-protocol/testdata/vectors"),
    resolve(root, "../hsulab-connect-protocol/testdata/vectors"),
  ])
    if (existsSync(candidate)) return candidate;
  throw new Error(
    "Set HSULAB_CONNECT_VECTORS to the hsulab-connect-protocol testdata/vectors directory",
  );
}

const seconds = (since: number) => Math.round((Date.now() - since) / 1000);
const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);

type Result = { step: CiStep; ok: boolean; seconds: number; log: string; skipped?: string };

async function main() {
  const started = Date.now();
  if (!docker(["info"]).ok) throw new Error("Docker is required for the local CI entry point");
  validateSteps(CI_STEPS);
  const only = process.env.CI_ONLY;
  const byName = new Map(CI_STEPS.map((step) => [step.name, step]));
  const selected = new Set<CiStep>();
  const include = (step: CiStep) => {
    if (selected.has(step)) return;
    selected.add(step);
    for (const name of step.needs ?? []) include(byName.get(name)!);
  };
  for (const step of CI_STEPS) if (!only || step.name.includes(only)) include(step);
  const steps = CI_STEPS.filter((step) => selected.has(step));
  if (steps.length === 0) throw new Error(`No CI step matches "${only}"`);
  const jobs = Number(process.env.CI_JOBS ?? availableParallelism());
  if (!Number.isSafeInteger(jobs) || jobs < 1)
    throw new Error("CI_JOBS must be a positive integer");
  const failFast = process.env.CI_FAIL_FAST === "1";

  const pgPort = process.env.CI_PG_PORT
    ? checkTestPort(Number(process.env.CI_PG_PORT))
    : await freePort();
  const s3Port = process.env.CI_S3_PORT
    ? checkTestPort(Number(process.env.CI_S3_PORT))
    : await freePort();
  if (pgPort === s3Port) throw new Error("PostgreSQL and object storage need distinct ports");
  const pgName = `portal-ci-pg-${run_id}`;
  const s3Name = `portal-ci-s3-${run_id}`;
  const base = `postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${pgPort}`;
  const s3Endpoint = `http://127.0.0.1:${s3Port}`;
  const logs = mkdtempSync(join(tmpdir(), "portal-ci-"));
  const running = new Map<CiStep, ChildProcess>();
  const temporaryDirs = new Set<string>();
  const cleanup = () => {
    for (const child of running.values()) killGroup(child);
    docker(["rm", "-f", pgName]);
    docker(["rm", "-f", s3Name]);
    for (const path of temporaryDirs) rmSync(path, { recursive: true, force: true });
  };
  process.once("exit", cleanup);
  process.once("SIGINT", () => process.exit(130));
  process.once("SIGTERM", () => process.exit(143));

  console.log(
    `[ci] ${steps.length} steps, ${jobs} at once; postgres on 127.0.0.1:${pgPort}, object storage on 127.0.0.1:${s3Port}`,
  );
  // A throwaway server: data in memory and durability settings off (nothing here survives the run, and
  // the developer's SSD is not written), and room for every parallel step's connection pools.
  const pg = docker([
    "run",
    "-d",
    "--rm",
    "--name",
    pgName,
    "--shm-size=512m",
    "--tmpfs",
    "/var/lib/postgresql/data",
    "-e",
    `POSTGRES_USER=${PG_USER}`,
    "-e",
    `POSTGRES_PASSWORD=${PG_PASSWORD}`,
    "-e",
    `POSTGRES_DB=${TEMPLATE_DB}`,
    "-p",
    `127.0.0.1:${pgPort}:5432`,
    "postgres:17",
    "-c",
    "max_connections=1000",
    "-c",
    "fsync=off",
    "-c",
    "synchronous_commit=off",
    "-c",
    "full_page_writes=off",
  ]);
  if (!pg.ok) throw new Error(`postgres container: ${pg.out}`);
  const s3 = docker([
    "run",
    "-d",
    "--rm",
    "--name",
    s3Name,
    // RustFS runs as its own user: the in-memory volume must be writable by it.
    "--tmpfs",
    "/data:mode=1777",
    "-e",
    `RUSTFS_ACCESS_KEY=${RUSTFS_KEY}`,
    "-e",
    `RUSTFS_SECRET_KEY=${RUSTFS_SECRET}`,
    "-e",
    "RUSTFS_VOLUMES=/data",
    "-e",
    "RUSTFS_CONSOLE_ENABLE=false",
    "-p",
    `127.0.0.1:${s3Port}:9000`,
    "rustfs/rustfs:1.0.0",
  ]);
  if (!s3.ok) throw new Error(`object storage container: ${s3.out}`);

  // Hermetic: only what a CI machine has, so a developer's local config (mise's .env.local, a shell's
  // exported variables) cannot change what the checks test. NODE_AUTH_TOKEN is the one secret the install needs.
  const inherited = [
    "PATH",
    "HOME",
    "USER",
    "LANG",
    "LC_ALL",
    "TERM",
    "SHELL",
    "NODE_AUTH_TOKEN",
    "BUN_INSTALL",
    "DOCKER_HOST",
    "XDG_CACHE_HOME",
    "CHROME_BIN",
  ];
  const base_env = Object.fromEntries(
    inherited.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])),
  ) as Record<string, string>;

  // Bootstrap while the containers start: a clean checkout has no node_modules and no generated
  // Prisma client, and every step needs both.
  let phase = Date.now();
  for (const args of [
    ["install", "--frozen-lockfile"],
    ["run", "db:generate"],
  ]) {
    const boot = spawnSync("bun", args, { cwd: root, stdio: "inherit", env: base_env });
    if (boot.status !== 0) throw new Error(`bootstrap "bun ${args.join(" ")}" failed`);
  }
  console.log(`[ci] bootstrap ${seconds(phase)}s`);

  phase = Date.now();
  const pgReady = () =>
    docker(["exec", pgName, "pg_isready", "-h", "127.0.0.1", "-U", PG_USER, "-d", TEMPLATE_DB]).ok;
  // TCP, not the socket: the image's init server listens on the socket alone, so this waits for the real one.
  await waitUntil("postgres", pgReady);
  await waitUntil("object storage", async () => {
    try {
      await fetch(s3Endpoint);
      return true;
    } catch {
      return false;
    }
  });
  const migrate = spawnSync("bun", ["run", "db:deploy"], {
    cwd: root,
    stdio: "inherit",
    env: { ...base_env, DATABASE_URL: `${base}/${TEMPLATE_DB}` },
  });
  if (migrate.status !== 0) throw new Error(`migrations for ${TEMPLATE_DB} failed`);
  // Every step's databases at once, each a fresh copy of the migrated template. One psql session, one
  // statement at a time (CREATE DATABASE cannot run in a transaction, and copies of one template must not overlap).
  const sql = steps
    .flatMap((step) => step.dbs)
    .map(
      (name) =>
        `DROP DATABASE IF EXISTS ${name} WITH (FORCE); CREATE DATABASE ${name} TEMPLATE ${TEMPLATE_DB};`,
    )
    .join("\n");
  if (sql) {
    const created = docker(
      [
        "exec",
        "-i",
        pgName,
        "psql",
        "-q",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        PG_USER,
        "-d",
        "postgres",
      ],
      sql,
    );
    if (!created.ok) throw new Error(`creating the step databases: ${created.out}`);
  }
  console.log(
    `[ci] services, migrations and ${steps.flatMap((s) => s.dbs).length} databases ${seconds(phase)}s`,
  );

  const vectors = vectorsDir();
  const sharedEnv: Record<string, string> = {
    ...base_env,
    CI_DATABASE_BASE: base,
    OTP_SECRET: "ci-only-otp-secret-at-least-32-characters",
    PUBLIC_ORIGIN: "http://localhost:5174",
    HSULAB_CONNECT_VECTORS: vectors,
  };

  const results = new Map<CiStep, Result>();
  const pending = [...steps];
  let failed = false;

  const finish = (result: Result) => {
    results.set(result.step, result);
    const done = results.size;
    const label = `${result.skipped ? "skip" : result.ok ? "ok" : "FAILED"} ${String(result.seconds).padStart(4)}s ${result.step.name}`;
    const progress = `[ci] ${String(done).padStart(2)}/${steps.length} ${label}`;
    if (!result.ok && !result.skipped) {
      if (github) console.log(`::error title=CI step failed::${result.step.name}`);
      console.log(`\n${progress}\n${"-".repeat(80)}\n${result.log.trimEnd()}\n${"-".repeat(80)}\n`);
    } else if (verbose && result.log) {
      if (github) console.log(`::group::${progress}`);
      else console.log(progress);
      console.log(result.log.trimEnd());
      if (github) console.log("::endgroup::");
    } else console.log(progress);
  };

  const launch = (step: CiStep) =>
    new Promise<void>((done) => {
      const began = Date.now();
      const index = steps.indexOf(step) + 1;
      // Chrome needs a short socket path. Keep Docker bind mounts on the normal temp volume.
      const tempRoot =
        process.platform === "darwin" && step.name === "Dashboard: unit and browser tests"
          ? "/private/tmp"
          : logs;
      const stepTmp = mkdtempSync(join(tempRoot, "portal-step-"));
      temporaryDirs.add(stepTmp);
      const env: Record<string, string> = {
        ...sharedEnv,
        // Its own database and temporary directory: no step sees another's rows or files.
        DATABASE_URL: `${base}/${step.dbs[0] ?? NO_DB}`,
        TMPDIR: stepTmp,
      };
      for (const [key, value] of Object.entries(step.env))
        env[key] = value.replaceAll("{{S3_ENDPOINT}}", s3Endpoint);
      const chunks: Buffer[] = [];
      const child = spawn("bash", ["-eo", "pipefail", "-c", step.run], {
        cwd: root,
        env,
        stdio: ["ignore", "pipe", "pipe"],
        detached: true,
      });
      running.set(step, child);
      child.stdout?.on("data", (chunk: Buffer) => chunks.push(chunk));
      child.stderr?.on("data", (chunk: Buffer) => chunks.push(chunk));
      child.on("error", (error) => chunks.push(Buffer.from(`\n${error.message}\n`)));
      child.on("close", (code, signal) => {
        running.delete(step);
        const log = Buffer.concat(chunks).toString("utf8");
        writeFileSync(join(logs, `${String(index).padStart(2, "0")}-${slug(step.name)}.log`), log);
        rmSync(stepTmp, { recursive: true, force: true });
        temporaryDirs.delete(stepTmp);
        const ok = code === 0;
        const tail = ok ? "" : `\n[ci] exit ${signal ?? code}`;
        finish({ step, ok, seconds: seconds(began), log: log + tail });
        if (!ok) failed = true;
        done();
      });
    });

  // A step starts once a slot is free and every step it needs has passed.
  const heartbeat = setInterval(() => {
    if (running.size)
      console.log(
        `[ci] … ${seconds(started)}s, running: ${[...running.keys()].map((s) => s.name).join(" | ")}`,
      );
  }, 60_000);
  phase = Date.now();
  await new Promise<void>((allDone) => {
    const pump = () => {
      for (const step of [...pending]) {
        const needs = (step.needs ?? []).flatMap((name) => steps.filter((s) => s.name === name));
        const blocked = needs.find((need) => results.get(need) && !results.get(need)!.ok);
        if (blocked || (failed && failFast)) {
          pending.splice(pending.indexOf(step), 1);
          finish({
            step,
            ok: false,
            seconds: 0,
            log: "",
            skipped: blocked ? `needs "${blocked.name}"` : "an earlier step failed",
          });
          continue;
        }
        if (running.size >= jobs || [...running.keys()].some((current) => current.exclusive)) break;
        if (step.exclusive && running.size) continue;
        if (!needs.every((need) => results.get(need)?.ok)) continue;
        pending.splice(pending.indexOf(step), 1);
        void launch(step).then(pump);
      }
      if (!pending.length && !running.size) allDone();
    };
    pump();
  });
  clearInterval(heartbeat);

  const all = [...results.values()];
  const slowest = all
    .filter((r) => !r.skipped)
    .sort((a, b) => b.seconds - a.seconds)
    .slice(0, 12);
  const busy = all.reduce((sum, r) => sum + r.seconds, 0);
  console.log(
    `\n[ci] steps ${seconds(phase)}s wall (${busy}s of step time, ${jobs} at once); slowest:`,
  );
  for (const r of slowest) console.log(`[ci]   ${String(r.seconds).padStart(4)}s  ${r.step.name}`);
  const failures = all.filter((r) => !r.ok);
  if (failures.length) {
    console.log(`\n[ci] ${failures.length} of ${steps.length} steps did not pass:`);
    for (const r of failures)
      console.log(`[ci]   ${r.skipped ? `skipped (${r.skipped})` : "FAILED"}: ${r.step.name}`);
    console.log(`[ci] logs: ${logs}`);
    throw new Error(`[ci] failed after ${seconds(started)}s`);
  }
  rmSync(logs, { recursive: true, force: true });
  console.log(`\n[ci] all ${steps.length} steps passed in ${seconds(started)}s`);
}

function killGroup(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  try {
    process.kill(-child.pid, "SIGTERM");
  } catch {
    // already gone
  }
}

if (import.meta.main)
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
