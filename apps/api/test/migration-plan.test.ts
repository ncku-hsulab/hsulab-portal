import assert from "node:assert/strict";
import { test } from "node:test";
import {
  agentCurrent,
  agentRelease,
  classify,
  gatewayGate,
  plan,
  // @ts-expect-error — a plain ES module the release receiver also runs with `bun -e`.
} from "../../../deploy/k8s/migration-plan.mjs";
import { readFileSync } from "node:fs";
import {
  agentCurrent as portalAgentCurrent,
  agentRelease as portalAgentRelease,
  MIN_AGENT_VERSION,
} from "../src/features/app-routes/agent-release.ts";

test("expand-only migrations run while the previous release keeps serving", () => {
  assert.equal(
    classify(
      'CREATE TABLE "Note" ("id" TEXT NOT NULL, CONSTRAINT "Note_pkey" PRIMARY KEY ("id"));',
    ),
    null,
  );
  assert.equal(classify('ALTER TABLE "User" ADD COLUMN "bio" TEXT;'), null);
  assert.equal(classify('ALTER TABLE "User" ADD COLUMN "n" INTEGER NOT NULL DEFAULT 0;'), null);
  assert.equal(classify('CREATE INDEX "User_email_idx" ON "User"("email");'), null);
  // Comments never decide; only the explicit markers do.
  assert.equal(classify("-- we used to DROP TABLE here\nCREATE TABLE x (id int);"), null);
});

test("anything the previous release may break on needs the stopped-writer flow", () => {
  assert.match(classify('DROP TABLE "Old";') ?? "", /drops/);
  assert.match(classify('ALTER TABLE "User" DROP COLUMN "bio";') ?? "", /drops/);
  assert.match(classify('ALTER TABLE "User" RENAME COLUMN "a" TO "b";') ?? "", /renames/);
  assert.match(classify('ALTER TABLE "User" ALTER COLUMN "a" SET NOT NULL;') ?? "", /tightens/);
  assert.match(classify('ALTER TABLE "User" ADD COLUMN "n" INTEGER NOT NULL;') ?? "", /required/);
  assert.match(classify('DELETE FROM "Session";') ?? "", /removes rows/);
});

test("reviewed markers override the heuristics in either direction", () => {
  assert.equal(classify('-- hsulab:online-safe\nDROP INDEX "x";'), null);
  assert.equal(
    classify("-- hsulab:requires-downtime\nCREATE TABLE y (id int);"),
    "marked requires-downtime",
  );
  assert.equal(plan([]), "PLAN online");
  assert.equal(
    plan([
      { name: "1_a", sql: "DROP TABLE a;" },
      { name: "2_b", sql: "CREATE TABLE b (id int);" },
    ]),
    "PLAN downtime 1_a: drops something the old release uses",
  );
});

const now = Date.parse("2026-12-04T10:00:00Z");
const seen = (secondsAgo: number) => new Date(now - secondsAgo * 1000);

test("the image's required agent release is the one Portal serves", () => {
  const file = JSON.parse(
    readFileSync(new URL("../gateway-agent-minimum.json", import.meta.url), "utf8"),
  ) as { agentVersion: string };
  assert.equal(file.agentVersion, MIN_AGENT_VERSION);
});

test("the preflight and Portal agree on which release an agent runs", () => {
  const cases = [
    // Reports its release (v0.1.85 and later).
    { agentVersion: "v0.1.85", accessGeneration: 5n, lastError: null },
    { agentVersion: "v0.2.0", accessGeneration: null, lastError: "access_state_stale" },
    // v0.1.84: no release, holds a fresh format-2 state.
    { agentVersion: null, accessGeneration: 7n, lastError: null },
    { agentVersion: null, accessGeneration: 7n, lastError: "certificate_expiring" },
    // v0.1.83 against a format-2 Portal: never acks a generation, reports stale access.
    { agentVersion: null, accessGeneration: null, lastError: "access_state_missing" },
    { agentVersion: null, accessGeneration: 3n, lastError: "x; access_state_stale" },
    // A build without a release tag.
    { agentVersion: "dev", accessGeneration: 3n, lastError: null },
  ];
  const releases = ["v0.1.85", "v0.2.0", "v0.1.84", "v0.1.84", null, null, "dev"];
  const atLeast84 = [true, true, true, true, false, false, false];
  const atLeast86 = [false, true, false, false, false, false, false];
  cases.forEach((report, index) => {
    assert.equal(agentRelease(report), releases[index]);
    assert.equal(portalAgentRelease(report), releases[index]);
    for (const [minimum, expected] of [
      ["v0.1.84", atLeast84],
      ["v0.1.86", atLeast86],
    ] as const) {
      assert.equal(agentCurrent(report, minimum), expected[index], `${index} ${minimum}`);
      assert.equal(portalAgentCurrent(report, minimum), expected[index], `${index} ${minimum}`);
    }
  });
  // Versions compare as numbers, not text.
  const v = (agentVersion: string) => ({ agentVersion, accessGeneration: 1n, lastError: null });
  assert.equal(agentCurrent(v("v0.1.100"), "v0.1.99"), true);
  assert.equal(portalAgentCurrent(v("v0.1.100"), "v0.1.99"), true);
  assert.equal(agentCurrent(v("v0.10.0"), "v0.9.9"), true);
  assert.equal(agentCurrent(v("v0.1.9"), "v0.1.10"), false);
});

test("a release waits for every online gateway agent to run the release it needs", () => {
  const reports = [
    {
      agentId: "gw-new",
      lastSeenAt: seen(10),
      accessGeneration: 9n,
      lastError: null,
      agentVersion: "v0.1.85",
    },
    // v0.1.84 in production: inferred from the state it holds, so it passes v0.1.84.
    { agentId: "gw-84", lastSeenAt: seen(30), accessGeneration: 9n, lastError: null },
    // Offline for ten minutes: it serves nothing, so it does not hold a release.
    {
      agentId: "gw-gone",
      lastSeenAt: seen(600),
      accessGeneration: null,
      lastError: "access_state_stale",
    },
  ];
  assert.deepEqual(gatewayGate("v0.1.84", reports, now), { line: "GATEWAY ok", behind: [] });
  const next = gatewayGate("v0.1.86", reports, now);
  assert.equal(next.line, "GATEWAY hold agent v0.1.86: gw-new (v0.1.85); gw-84 (v0.1.84)");
  assert.deepEqual(next.behind, [
    { agentId: "gw-new", agentVersion: "v0.1.85" },
    { agentId: "gw-84", agentVersion: "v0.1.84" },
  ]);
  const stale = gatewayGate(
    "v0.1.84",
    [
      {
        agentId: "gw-83",
        lastSeenAt: seen(5),
        accessGeneration: null,
        lastError: "access_state_stale",
      },
    ],
    now,
  );
  assert.equal(stale.line, "GATEWAY hold agent v0.1.84: gw-83 (unknown)");
  assert.equal(gatewayGate("v0.1.84", [], now).line, "GATEWAY ok");
});
