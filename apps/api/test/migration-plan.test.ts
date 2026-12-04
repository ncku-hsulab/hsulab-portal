import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error — a plain ES module the release receiver also runs with `bun -e`.
import { agentFormats, classify, gatewayGate, plan } from "../../../deploy/k8s/migration-plan.mjs";
import { readFileSync } from "node:fs";
import {
  ACCESS_STATE_FORMAT,
  agentFormats as portalAgentFormats,
} from "../src/features/app-routes/agent-formats.ts";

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

test("the image's required access format is the one Portal sends", () => {
  const file = JSON.parse(
    readFileSync(new URL("../gateway-access-format.json", import.meta.url), "utf8"),
  ) as { accessFormat: number };
  assert.equal(file.accessFormat, ACCESS_STATE_FORMAT);
});

test("the preflight and Portal agree on what an agent reads", () => {
  const cases = [
    // Reports its formats (v0.1.85 and later).
    { accessFormats: [1, 2], accessGeneration: 5n, lastError: null },
    { accessFormats: [1, 2, 3], accessGeneration: null, lastError: "access_state_stale" },
    // v0.1.84: no formats, holds a fresh format-2 state.
    { accessFormats: [], accessGeneration: 7n, lastError: null },
    { accessFormats: [], accessGeneration: 7n, lastError: "certificate_expiring" },
    // v0.1.83 against a format-2 Portal: never acks a generation, reports stale access.
    { accessFormats: [], accessGeneration: null, lastError: "access_state_missing" },
    { accessFormats: [], accessGeneration: 3n, lastError: "x; access_state_stale" },
  ];
  const expected = [[1, 2], [1, 2, 3], [2], [2], [1], [1]];
  cases.forEach((report, index) => {
    assert.deepEqual(agentFormats(report), expected[index]);
    assert.deepEqual(portalAgentFormats(report), expected[index]);
  });
  // Rows read before this release's migration have no accessFormats column at all.
  assert.deepEqual(agentFormats({ accessGeneration: 7n, lastError: null }), [2]);
});

test("a release waits for every online gateway agent to read its access format", () => {
  const reports = [
    {
      agentId: "gw-new",
      lastSeenAt: seen(10),
      accessGeneration: 9n,
      lastError: null,
      agentVersion: "v0.1.85",
      accessFormats: [1, 2],
    },
    // v0.1.84 in production today: format 2 by inference, so the first gated release passes.
    { agentId: "gw-84", lastSeenAt: seen(30), accessGeneration: 9n, lastError: null },
    // Offline for ten minutes: it serves nothing, so it does not hold a release.
    {
      agentId: "gw-gone",
      lastSeenAt: seen(600),
      accessGeneration: null,
      lastError: "access_state_stale",
    },
  ];
  assert.deepEqual(gatewayGate(2, reports, now), { line: "GATEWAY ok", behind: [] });
  const next = gatewayGate(3, reports, now);
  assert.equal(
    next.line,
    "GATEWAY hold format 3: gw-new (v0.1.85, reads 1,2); gw-84 (unknown, reads 2)",
  );
  assert.deepEqual(
    next.behind.map((agent: { agentId: string }) => agent.agentId),
    ["gw-new", "gw-84"],
  );
  const stale = gatewayGate(
    2,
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
  assert.match(stale.line, /^GATEWAY hold format 2: gw-83 \(unknown, reads 1\)$/);
  assert.equal(gatewayGate(2, [], now).line, "GATEWAY ok");
});
