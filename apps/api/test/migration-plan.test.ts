import assert from "node:assert/strict";
import { test } from "node:test";
// @ts-expect-error — a plain ES module the release receiver also runs with `bun -e`.
import { classify, plan } from "../../../deploy/k8s/migration-plan.mjs";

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
