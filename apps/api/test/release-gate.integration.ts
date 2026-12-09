import { isLocalTestHost } from "./support/local-db.ts";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createDb } from "../src/lib/db.ts";
import { noticeReleaseHolds } from "../src/features/app-routes/release-holds.ts";

// The release preflight (deploy/k8s/migration-plan.mjs) against a real database: which online
// gateway agents hold a release, the hold Portal notifies administrators of once, and the
// database before this release's migration (no new columns or table) still answering.
const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = `/${process.env.RELEASE_GATE_TEST_DATABASE ?? "portal_release_gate_test"}`;
if (!/^\/portal_[a-z0-9_]+_test$/.test(databaseUrl.pathname))
  throw new Error("Only an isolated Portal test database is allowed");
const db = createDb(databaseUrl.href);
if ((await db.gatewayAgentReport.count()) !== 0)
  throw new Error("Release gate database must be empty");

const script = readFileSync("deploy/k8s/migration-plan.mjs", "utf8");
// The gate is checked against a fixed minimum (v0.1.84), not the one this image ships with:
// a working directory with this repository's migrations and its own minimum file.
const workdir = mkdtempSync(join(tmpdir(), "release-gate-"));
symlinkSync(resolve("prisma"), join(workdir, "prisma"));
mkdirSync(join(workdir, "apps/api"), { recursive: true });
writeFileSync(join(workdir, "apps/api/gateway-agent-minimum.json"), '{"agentVersion":"v0.1.84"}');
/**
 * Runs the preflight as the receiver's Job does: `bun -e` in the image's working directory.
 * `tz` sets the Job's zone: report times are UTC whatever the zone (migration-plan.mjs).
 */
const preflight = (release = "v0.1.99", tz = process.env.TZ) => {
  const result = spawnSync("bun", ["-e", script], {
    cwd: workdir,
    encoding: "utf8",
    env: {
      ...process.env,
      ...(tz ? { TZ: tz } : {}),
      HSULAB_PLAN: "run",
      HSULAB_RELEASE: release,
      DATABASE_URL: databaseUrl.href,
    },
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split("\n");
};

try {
  await db.role.upsert({
    where: { key: "admin" },
    create: { key: "admin", label: "admin" },
    update: {},
  });
  const admin = await db.user.create({
    data: {
      username: "gate-admin",
      email: "gate-admin@hsulab.test",
      displayName: "Gate admin",
      status: "ACTIVE",
      // IT notifications reach only administrators who turned the switch on.
      itNotifications: true,
      roles: { create: [{ role: { connect: { key: "admin" } } }] },
    },
  });
  const now = Date.now();
  await db.gatewayAgentReport.createMany({
    data: [
      // Reports its release (v0.1.85 on).
      {
        agentId: "gw-new",
        lastSeenAt: new Date(now - 5_000),
        accessGeneration: 9n,
        agentVersion: "v0.1.85",
      },
      // v0.1.84: says nothing, reads the format-2 state it holds.
      { agentId: "gw-84", lastSeenAt: new Date(now - 10_000), accessGeneration: 9n },
      // Offline for an hour: serves nothing, holds nothing up.
      {
        agentId: "gw-gone",
        lastSeenAt: new Date(now - 3_600_000),
        lastError: "access_state_stale",
      },
    ],
  });
  assert.deepEqual(preflight(), ["GATEWAY ok", "PLAN online"]);
  // West of UTC a local-time read puts the hour-old report in the future: still offline.
  assert.deepEqual(preflight("v0.1.99", "America/Los_Angeles"), ["GATEWAY ok", "PLAN online"]);
  assert.equal(await db.gatewayReleaseHold.count(), 0);

  // v0.1.83 against a format-2 Portal: never acks a generation and reports a stale state.
  await db.gatewayAgentReport.create({
    data: { agentId: "gw-83", lastSeenAt: new Date(now - 2_000), lastError: "access_state_stale" },
  });
  // East of UTC (the lab's Asia/Taipei) a local-time read made every agent eight hours old,
  // so offline, and the gate passed: a fresh agent must count as online in any zone.
  for (const tz of ["UTC", "Asia/Taipei", "America/Los_Angeles"])
    assert.deepEqual(
      preflight("v0.1.99", tz),
      ["GATEWAY hold agent v0.1.84: gw-83 (unknown)", "PLAN online"],
      tz,
    );
  preflight(); // The receiver retries every minute: still one hold, one notice.
  const hold = await db.gatewayReleaseHold.findUniqueOrThrow({ where: { version: "v0.1.99" } });
  assert.equal(hold.requiredAgentVersion, "v0.1.84");
  assert.deepEqual(hold.agents, [{ agentId: "gw-83", agentVersion: null }]);

  assert.equal(await noticeReleaseHolds(db), 1);
  assert.equal(await noticeReleaseHolds(db), 0, "administrators hear about a release once");
  const notice = await db.notification.findFirstOrThrow({ where: { recipientId: admin.id } });
  assert.equal(notice.topic, "system.gateway_release_held");
  assert.deepEqual(notice.data, { version: "v0.1.99", agents: ["gw-83"], count: 1 });
  assert.ok(
    (await db.gatewayReleaseHold.findUniqueOrThrow({ where: { version: "v0.1.99" } })).notifiedAt,
  );

  // Updated: the agent says its release, and the same release goes through.
  await db.gatewayAgentReport.update({
    where: { agentId: "gw-83" },
    data: {
      agentVersion: "v0.1.99",
      accessGeneration: 10n,
      lastError: null,
    },
  });
  assert.deepEqual(preflight(), ["GATEWAY ok", "PLAN online"]);

  // The database before this release's migration (202612060004): the hold names a format.
  await db.gatewayAgentReport.update({
    where: { agentId: "gw-83" },
    data: { agentVersion: null, accessGeneration: null, lastError: "access_state_stale" },
  });
  await db.$executeRawUnsafe(
    'ALTER TABLE "GatewayAgentReport" ADD COLUMN "accessFormats" INTEGER[] NOT NULL DEFAULT \'{}\'',
  );
  await db.gatewayReleaseHold.deleteMany({});
  await db.$executeRawUnsafe(
    'ALTER TABLE "GatewayReleaseHold" DROP COLUMN "requiredAgentVersion", ADD COLUMN "requiredFormat" INTEGER NOT NULL',
  );
  const before = preflight("v0.1.100");
  assert.deepEqual(before, ["GATEWAY hold agent v0.1.84: gw-83 (unknown)", "PLAN online"]);
  const [old] = await db.$queryRawUnsafe<{ requiredFormat: number; agents: unknown }[]>(
    'SELECT "requiredFormat", "agents" FROM "GatewayReleaseHold" WHERE "version" = \'v0.1.100\'',
  );
  assert.deepEqual(old, {
    requiredFormat: 2,
    agents: [{ agentId: "gw-83", agentVersion: null }],
  });

  // And before the hold table existed at all: the receiver's log is the record.
  await db.$executeRawUnsafe('DROP TABLE "GatewayReleaseHold"');
  assert.equal(preflight("v0.1.101")[0], "GATEWAY hold agent v0.1.84: gw-83 (unknown)");
  console.log(
    "Release gate verified: online agents older than the release an image needs hold it, inferred v0.1.84 agents pass, in any time zone, one notice per held release, and the database before the migration still records the hold.",
  );
} finally {
  await db.$disconnect();
}
