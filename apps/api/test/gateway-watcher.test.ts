import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import test from "node:test";
import { OpenAPIHono } from "@hono/zod-openapi";
import { registerGateway } from "../src/features/gateway/gateway.ts";
import { GenerationWatcher } from "../src/features/gateway/signed-stream.ts";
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
  const waits = Array.from({ length: 20 }, () => watcher.wait(3, 5_000));
  await pause(55);
  assert.ok(reads >= 2 && reads <= 6, `one read per interval for all waiters, saw ${reads}`);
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
