import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerGateway } from "../src/features/gateway/gateway.ts";
import {
  CachedGeneration,
  GenerationWatcher,
  SignedStream,
} from "../src/features/gateway/signed-stream.ts";
import { verifyConfig } from "../src/features/app-routes/gateway-config.ts";
import { readConfig } from "../src/lib/config.ts";
import type { Db } from "../src/lib/db.ts";

test("waiting requests share one generation reader that stops when none wait", async () => {
  let generation = 3,
    reads = 0;
  const watcher = new GenerationWatcher(async () => {
    reads++;
    return generation;
  }, 10);
  const started = Date.now();
  const waits = Array.from({ length: 20 }, () => watcher.wait(3, 5_000));
  // Bounded by time, not a fixed pause: CI runs checks in parallel, and a busy machine is slow, not wrong.
  for (const until = started + 2_000; reads < 2 && Date.now() < until;) await pause(5);
  const intervals = Math.ceil((Date.now() - started) / 10);
  assert.ok(
    reads >= 2 && reads <= intervals + 1,
    `one read per interval for all waiters, saw ${reads} in ${intervals} intervals`,
  );
  generation = 4;
  assert.deepEqual(await Promise.all(waits), Array(20).fill(4));
  assert.equal(watcher.waiting, 0);
  const idle = reads;
  await pause(50);
  assert.equal(reads, idle, "no reads while nobody waits");
});

test("a waiter ends at its timeout or abort with the latest generation, and sees read errors", async () => {
  let generation = 7;
  let fail = false;
  const watcher = new GenerationWatcher(async () => {
    if (fail) throw new Error("database unavailable");
    return generation;
  }, 5);
  assert.equal(await watcher.wait(7, 30), 7, "unchanged at the deadline");
  const controller = new AbortController();
  const aborted = watcher.wait(7, 5_000, controller.signal);
  controller.abort();
  assert.equal(await aborted, 7);
  assert.equal(await watcher.wait(7, 5_000, controller.signal), 7, "already aborted");
  assert.equal(await watcher.wait(6, 5_000), 7, "an older `after` resolves on the first read");
  fail = true;
  await assert.rejects(watcher.wait(7, 5_000), /database unavailable/);
  assert.equal(watcher.waiting, 0);
  fail = false;
  generation = 8;
  assert.equal(await watcher.wait(7, 5_000), 8, "the reader restarts after a failure");
});

/** A listener under the test's control: `listening` and notifications are set by hand. */
function fakeChanges() {
  const wakes = new Map<string, Set<() => void>>();
  return {
    listening: true,
    subscribe(topic: string, wake: () => void) {
      const set = wakes.get(topic) ?? new Set();
      wakes.set(topic, set.add(wake));
      return () => set.delete(wake);
    },
    notify(topic: string) {
      for (const wake of wakes.get(topic) ?? []) wake();
    },
  };
}

test("a notification wakes waiters at once; the safety read is slow while listening", async () => {
  let generation = 1,
    reads = 0;
  const changes = fakeChanges();
  const watcher = new GenerationWatcher(
    async () => {
      reads++;
      return generation;
    },
    5,
    { changes, topic: "access", fallbackMs: 10_000 },
  );
  const waiting = watcher.wait(1, 5_000);
  await pause(60);
  assert.equal(reads, 0, "no polling at the short interval while notifications arrive");
  generation = 2;
  changes.notify("config");
  await pause(20);
  assert.equal(reads, 0, "another topic does not wake this watcher");
  const started = Date.now();
  changes.notify("access");
  assert.equal(await waiting, 2);
  assert.ok(Date.now() - started < 50, "woken by the notification, not a timer");
  assert.equal(reads, 1);
});

test("a notification just before the wait still wakes it, and one during a read rereads", async () => {
  let generation = 1,
    reads = 0;
  let release: () => void = () => undefined;
  const changes = fakeChanges();
  const watcher = new GenerationWatcher(
    async () => {
      reads++;
      const seen = generation;
      if (reads === 1) await new Promise<void>((resolve) => (release = resolve));
      return seen;
    },
    5,
    { changes, topic: "access", fallbackMs: 10_000 },
  );
  // The caller read 1; the change committed and notified before it started waiting.
  generation = 2;
  changes.notify("access");
  const first = watcher.wait(1, 5_000);
  await pause(10);
  assert.equal(reads, 1, "read at once for the notification nobody waited for");
  // A change commits while that read (which saw 2) is still in flight.
  generation = 3;
  changes.notify("access");
  release();
  assert.equal(await first, 2);
  const second = watcher.wait(2, 5_000);
  assert.equal(await second, 3, "the notification during the read was not lost");
  assert.ok(reads <= 3);
});

test("while the listener is down the watcher polls at the short interval", async () => {
  let generation = 1,
    reads = 0;
  const changes = fakeChanges();
  changes.listening = false;
  const watcher = new GenerationWatcher(
    async () => {
      reads++;
      return generation;
    },
    10,
    { changes, topic: "access", fallbackMs: 10_000 },
  );
  const waiting = watcher.wait(1, 5_000);
  // Bounded by time, not a fixed pause, so a busy machine (CI runs checks in parallel) cannot fail it;
  // the 10 s fallback would not poll twice within the bound.
  for (const until = Date.now() + 2_000; reads < 2 && Date.now() < until;) await pause(10);
  assert.ok(reads >= 2, `polled without notifications, saw ${reads}`);
  generation = 2;
  const started = Date.now();
  assert.equal(await waiting, 2);
  assert.ok(Date.now() - started < 2_000, "the next short poll, not the 10 s fallback");
});

test("the state endpoint answers 204 for unchanged and a signed state once the generation moves", async () => {
  const keys = generateKeyPairSync("ed25519");
  const token = "test-only-agent-token".padEnd(40, "x");
  let generation = 5n;
  let generationReads = 0;
  const readers = {
    gatewayAuthState: {
      async findUnique() {
        generationReads++;
        return { id: 1, generation };
      },
    },
    externalSession: { findMany: async () => [] },
    gatewaySession: { findMany: async () => [] },
    accessToken: { findMany: async () => [] },
    appRoute: { findMany: async () => [] },
    user: { findMany: async () => [] },
  };
  // The endpoint always seals the agent's identity key; an in-memory store is enough here.
  const identityKeys: { retiredAt: Date | null; createdAt: Date }[] = [];
  const gatewayIdentityKey = {
    findMany: async () => identityKeys.filter((row) => !row.retiredAt),
    findFirst: async () => identityKeys[0] ?? null,
    updateMany: async () => ({ count: 0 }),
    deleteMany: async () => ({ count: 0 }),
    create: async ({ data }: { data: { createdAt: Date } }) => {
      const row = { ...data, retiredAt: null };
      identityKeys.push(row);
      return row;
    },
  };
  const db = {
    ...readers,
    gatewayIdentityKey,
    $transaction: async (run: (tx: unknown) => unknown) =>
      run({ ...readers, gatewayIdentityKey, $executeRaw: async () => 0 }),
  } as unknown as Db;
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost:5432/unused_test",
    PUBLIC_ORIGIN: "http://localhost:5173",
    OTP_SECRET: "test-only".padEnd(32, "x"),
    GATEWAY_AGENT_TOKEN: token,
    GATEWAY_CONFIG_SIGNING_KEY: keys.privateKey
      .export({ format: "der", type: "pkcs8" })
      .toString("base64"),
  });
  const app = new OpenAPIHono();
  registerGateway(app, config, db);
  const state = (after: number, signal?: AbortSignal) =>
    app.request(
      new Request(`http://local.test/api/v1/gateway-agent/state?after=${after}`, {
        headers: { authorization: `Bearer ${token}` },
        ...(signal ? { signal } : {}),
      }),
    );
  const unauthorized = await app.request("/api/v1/gateway-agent/state?after=-1");
  assert.equal(unauthorized.status, 401);

  const full = await state(-1);
  assert.equal(full.status, 200);
  const signed = (await full.json()) as { generation: number; body: string; signature: string };
  assert.equal(signed.generation, 5);
  assert.ok(
    verifyConfig(
      signed.body,
      signed.signature,
      keys.publicKey.export({ format: "der", type: "spki" }).toString("base64"),
    ),
  );

  const controller = new AbortController();
  const unchanged = state(5, controller.signal);
  await pause(50);
  controller.abort();
  assert.equal((await unchanged).status, 204, "unchanged replies are empty");

  generationReads = 0;
  const waiting = Array.from({ length: 10 }, () => state(5));
  await pause(1_200);
  // Each request reads once on arrival; the shared watcher reads about five times a second.
  assert.ok(generationReads <= 10 + 8, `waiting requests share reads, saw ${generationReads}`);
  generation = 6n;
  const replies = await Promise.all(waiting);
  assert.deepEqual(
    replies.map((reply) => reply.status),
    Array(10).fill(200),
  );
  assert.equal(((await replies[0]!.json()) as { generation: number }).generation, 6);
});

test("a cached generation is read once per change, again after its age, and not cached unheard", async () => {
  let generation = 1;
  let clock = 0;
  let release: (() => void) | null = null;
  const changes = fakeChanges();
  const cached = new CachedGeneration(
    async () => {
      if (release === null) return generation;
      await new Promise<void>((resolve) => (release = resolve));
      return generation;
    },
    { changes, topic: "connect-directory" },
    { maxAgeMs: 1_000, now: () => clock },
  );
  assert.deepEqual(await Promise.all([cached.get(), cached.get(), cached.get()]), [1, 1, 1]);
  assert.equal(cached.reads, 1, "concurrent callers share one read");
  generation = 2;
  assert.equal(await cached.get(), 1, "kept until told");
  changes.notify("other");
  assert.equal(await cached.get(), 1);
  changes.notify("connect-directory");
  assert.equal(await cached.get(), 2);
  assert.equal(cached.reads, 2);
  generation = 3;
  clock = 999;
  assert.equal(await cached.get(), 2);
  clock = 1_000;
  assert.equal(await cached.get(), 3, "the safety re-read after maxAgeMs");
  assert.equal(cached.reads, 3);

  // A read that started before a notification is not kept: the change may have missed it.
  let parked: () => void = () => {};
  release = () => {};
  clock = 5_000;
  const early = cached.get();
  await pause(1);
  parked = release;
  changes.notify("connect-directory");
  generation = 4;
  release = null;
  parked();
  await early;
  const readsBefore = cached.reads;
  assert.equal(await cached.get(), 4);
  assert.equal(cached.reads, readsBefore + 1, "not kept: the next ask reads again");

  changes.listening = false;
  const before = cached.reads;
  await cached.get();
  await cached.get();
  assert.equal(cached.reads, before + 2, "without the listener every call reads");
});

test("the directory stream's long poll wakes through the cache on a notification", async () => {
  let generation = 5;
  let reads = 0;
  const changes = fakeChanges();
  const wakeOn = { changes, topic: "connect-directory", fallbackMs: 60_000 };
  const cached = new CachedGeneration(async () => {
    reads++;
    return generation;
  }, wakeOn);
  const stream = new SignedStream<{ generation: number }>({
    readGeneration: () => cached.get(),
    project: async () => ({ generation }),
    sign: () => "sig",
    wakeOn,
  });
  assert.equal(await stream.generation(), 5);
  const waiting = Array.from({ length: 10 }, () => stream.wait(5, 5_000));
  await pause(30);
  assert.equal(await stream.generation(), 5);
  assert.equal(reads, 1, "ten waiters and repeated asks: one read");
  generation = 6;
  changes.notify("connect-directory");
  assert.deepEqual(await Promise.all(waiting), Array(10).fill(6));
  assert.equal(reads, 2);
});
