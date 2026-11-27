import assert from "node:assert/strict";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { every } from "../src/lib/schedule.ts";

test("a job never overlaps itself and a wake during a run triggers exactly one more", async () => {
  let active = 0;
  let peak = 0;
  let runs = 0;
  let release = () => {};
  const job = every("test job", 60_000, async () => {
    runs++;
    peak = Math.max(peak, ++active);
    await new Promise<void>((resolve) => (release = resolve));
    active--;
  });
  await sleep(5);
  assert.equal(runs, 1);
  job.wake();
  job.wake();
  job.wake();
  release();
  await sleep(5);
  assert.equal(runs, 2, "wakes while running coalesce into one follow-up run");
  release();
  await sleep(5);
  assert.equal(runs, 2, "then it waits for the interval");
  assert.equal(peak, 1);
  await job.stop();
});

test("stop waits for the run in progress and prevents later runs", async () => {
  let finished = false;
  let runs = 0;
  const job = every(
    "test job",
    1,
    async () => {
      runs++;
      await sleep(20);
      finished = true;
    },
    { initialDelayMs: 0 },
  );
  await sleep(5);
  await job.stop();
  assert.equal(finished, true);
  const after = runs;
  job.wake();
  await sleep(10);
  assert.equal(runs, after);
});

test("a failing run is logged without its message and the job keeps running", async (t) => {
  const written: string[] = [];
  t.mock.method(process.stderr, "write", (chunk: string) => {
    written.push(chunk);
    return true;
  });
  let runs = 0;
  const job = every("test job", 1, async () => {
    runs++;
    throw new TypeError("secret upstream detail");
  });
  await sleep(20);
  await job.stop();
  assert.ok(runs >= 2);
  assert.ok(written.every((line) => !line.includes("secret")));
  assert.ok(written.some((line) => line.includes("test job failed (TypeError)")));
});
