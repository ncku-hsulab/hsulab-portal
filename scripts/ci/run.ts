// The one local and CI entry point for Portal (AGENTS.md: CI 推送前本機必須先綠). It starts throwaway
// Postgres and object-storage containers on free ports (CI_PG_PORT / CI_S3_PORT to pin them), creates and
// migrates every per-test database itself, then runs the checks in order. `bun run ci`, or
// `mise run ci`. CI_ONLY=<text> runs only the steps whose name contains it (a local aid; CI runs all).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import net from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CI_STEPS, type CiStep } from "./steps.ts";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const PG_USER = "portal";
const PG_PASSWORD = "ci-only-password";
const DEFAULT_DB = "portal_role_flow_test";
const RUSTFS_KEY = "ci-icon-access-key";
const RUSTFS_SECRET = "ci-icon-secret-key-only-not-production";
const run_id = `${process.pid}-${Date.now().toString(36)}`;

function freePort(): Promise<number> {
  return new Promise((done, fail) => {
    const server = net.createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => done(port));
    });
  });
}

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

async function main() {
  if (!docker(["info"]).ok) throw new Error("Docker is required for the local CI entry point");
  const pgPort = Number(process.env.CI_PG_PORT) || (await freePort());
  const s3Port = Number(process.env.CI_S3_PORT) || (await freePort());
  const pgName = `portal-ci-pg-${run_id}`;
  const s3Name = `portal-ci-s3-${run_id}`;
  const base = `postgresql://${PG_USER}:${PG_PASSWORD}@127.0.0.1:${pgPort}`;
  const s3Endpoint = `http://127.0.0.1:${s3Port}`;
  const cleanup = () => {
    docker(["rm", "-f", pgName]);
    docker(["rm", "-f", s3Name]);
  };
  process.once("exit", cleanup);
  process.once("SIGINT", () => process.exit(130));
  process.once("SIGTERM", () => process.exit(143));

  console.log(`[ci] postgres on 127.0.0.1:${pgPort}, object storage on 127.0.0.1:${s3Port}`);
  const pg = docker([
    "run",
    "-d",
    "--rm",
    "--name",
    pgName,
    "-e",
    `POSTGRES_USER=${PG_USER}`,
    "-e",
    `POSTGRES_PASSWORD=${PG_PASSWORD}`,
    "-e",
    `POSTGRES_DB=${DEFAULT_DB}`,
    "-p",
    `127.0.0.1:${pgPort}:5432`,
    "postgres:17",
  ]);
  if (!pg.ok) throw new Error(`postgres container: ${pg.out}`);
  const s3 = docker([
    "run",
    "-d",
    "--rm",
    "--name",
    s3Name,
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

  await waitUntil(
    "postgres",
    () => docker(["exec", pgName, "pg_isready", "-U", PG_USER, "-d", DEFAULT_DB]).ok,
  );
  // The image restarts once while it initialises: wait until the server stays up.
  await new Promise((done) => setTimeout(done, 3000));
  await waitUntil(
    "postgres",
    () => docker(["exec", pgName, "pg_isready", "-U", PG_USER, "-d", DEFAULT_DB]).ok,
  );
  await waitUntil("object storage", async () => {
    try {
      await fetch(s3Endpoint);
      return true;
    } catch {
      return false;
    }
  });

  // Hermetic: only what a CI machine has, so a developer's local config (mise's .env.local, a shell's
  // exported variables) cannot change what the checks test. NODE_AUTH_TOKEN is the one secret the install needs.
  const inherited = [
    "PATH",
    "HOME",
    "USER",
    "LANG",
    "LC_ALL",
    "TERM",
    "TMPDIR",
    "SHELL",
    "NODE_AUTH_TOKEN",
    "BUN_INSTALL",
    "DOCKER_HOST",
    "XDG_CACHE_HOME",
  ];
  const base_env = Object.fromEntries(
    inherited.flatMap((key) => (process.env[key] === undefined ? [] : [[key, process.env[key]]])),
  ) as Record<string, string>;
  const createDatabase = (name: string) => {
    if (!/^[a-z0-9_]+$/.test(name)) throw new Error(`refusing unexpected database name ${name}`);
    const sql = `DROP DATABASE IF EXISTS ${name} WITH (FORCE); CREATE DATABASE ${name};`;
    const result = docker(
      ["exec", "-i", pgName, "psql", "-v", "ON_ERROR_STOP=1", "-U", PG_USER, "-d", "postgres"],
      sql,
    );
    if (!result.ok) throw new Error(`create ${name}: ${result.out}`);
  };
  const migrate = (name: string) => {
    const result = spawnSync("bun", ["run", "db:deploy"], {
      cwd: root,
      stdio: "inherit",
      env: { ...base_env, DATABASE_URL: `${base}/${name}` },
    });
    if (result.status !== 0) throw new Error(`migrations for ${name} failed`);
  };

  const vectors = vectorsDir();
  const sharedEnv: Record<string, string> = {
    ...base_env,
    CI_DATABASE_BASE: base,
    DATABASE_URL: `${base}/${DEFAULT_DB}`,
    OTP_SECRET: "ci-only-otp-secret-at-least-32-characters",
    PUBLIC_ORIGIN: "http://localhost:5174",
    HSULAB_CONNECT_VECTORS: vectors,
  };
  // Bootstrap before any database work: a clean checkout has no node_modules and no generated Prisma
  // client, so `migrate` would fail with "prisma: command not found".
  for (const args of [
    ["install", "--frozen-lockfile"],
    ["run", "db:generate"],
  ]) {
    const boot = spawnSync("bun", args, { cwd: root, stdio: "inherit", env: base_env });
    if (boot.status !== 0) throw new Error(`bootstrap "bun ${args.join(" ")}" failed`);
  }
  createDatabase(DEFAULT_DB);
  migrate(DEFAULT_DB);

  const only = process.env.CI_ONLY;
  const steps: CiStep[] = CI_STEPS.filter((step) => !only || step.name.includes(only));
  let index = 0;
  for (const step of steps) {
    index++;
    console.log(`\n[ci] ${index}/${steps.length} ${step.name}`);
    for (const name of step.dbs) {
      createDatabase(name);
      migrate(name);
    }
    const env: Record<string, string> = { ...sharedEnv };
    for (const [key, value] of Object.entries(step.env))
      env[key] = value.replaceAll("{{S3_ENDPOINT}}", s3Endpoint);
    const started = Date.now();
    const result = spawnSync("bash", ["-eo", "pipefail", "-c", step.run], {
      cwd: root,
      stdio: "inherit",
      env,
    });
    const seconds = Math.round((Date.now() - started) / 1000);
    if (result.status !== 0) throw new Error(`[ci] failed at "${step.name}" after ${seconds}s`);
    console.log(`[ci] ok (${seconds}s)`);
  }
  console.log(`\n[ci] all ${steps.length} steps passed`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
