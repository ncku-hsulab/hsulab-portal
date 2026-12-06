import assert from "node:assert/strict";
import { test } from "node:test";
import { rateLimit, takeHit } from "../src/lib/rate-limit.ts";
import type { Db } from "../src/lib/db.ts";
import { fakeRateLimitBuckets } from "./fake-rate-limit.ts";

/** A client over the in-memory buckets that counts the statements reaching "the database". */
function fakeClient(withTransactions: boolean) {
  const buckets = fakeRateLimitBuckets();
  const client = {
    statements: 0,
    async $queryRaw(strings: TemplateStringsArray, ...values: unknown[]) {
      client.statements++;
      return buckets(strings, ...values) ?? [];
    },
    ...(withTransactions && { $transaction: async () => undefined }),
  };
  return client;
}

test("a subject over its limit is refused from memory until the shared window ends", async () => {
  const client = fakeClient(true);
  const db = client as unknown as Db;
  const rule = rateLimit("test-known-limited", 2, 60_000);
  assert.equal((await takeHit(db, rule, "a")).limited, false);
  assert.equal((await takeHit(db, rule, "a")).limited, false);
  const first = await takeHit(db, rule, "a");
  assert.deepEqual([first.limited, first.count], [true, 3], "the database says limited");
  assert.equal(client.statements, 3);
  for (let hit = 0; hit < 20; hit++) {
    const again = await takeHit(db, rule, "a");
    assert.equal(again.limited, true);
    assert.ok(again.retryAfter >= 1 && again.retryAfter <= 60);
  }
  assert.equal(client.statements, 3, "a flood costs no further writes");
  assert.equal((await takeHit(db, rule, "a")).count, 24, "counts keep growing (once-only alerts)");
  assert.equal((await takeHit(db, rule, "b")).limited, false, "other subjects still count");
  assert.equal(client.statements, 4);
});

test("inside a transaction every hit reaches the database (it may roll back)", async () => {
  const client = fakeClient(false);
  const tx = client as unknown as Db;
  const rule = rateLimit("test-in-transaction", 1, 60_000);
  for (let hit = 0; hit < 5; hit++) await takeHit(tx, rule, "a");
  assert.equal(client.statements, 5);
});

test("a window that ended counts again in the database", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const client = fakeClient(true);
  const db = client as unknown as Db;
  const rule = rateLimit("test-window-end", 1, 2_000);
  await takeHit(db, rule, "a");
  assert.equal((await takeHit(db, rule, "a")).limited, true);
  assert.equal((await takeHit(db, rule, "a")).limited, true);
  assert.equal(client.statements, 2);
  t.mock.timers.tick(2_000);
  assert.equal((await takeHit(db, rule, "a")).limited, false, "a new window");
  assert.equal(client.statements, 3);
});
