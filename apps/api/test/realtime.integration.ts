import { isLocalTestHost } from "./support/local-db.ts";
// The realtime channel across two API replicas sharing one database (docs/REALTIME.md): an
// event published through one replica reaches a stream held by the other, filtered per viewer,
// with heartbeats, resume after Last-Event-ID, a per-person cap, presence and revocation.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { createApp } from "../src/app.ts";
import { GATEWAY_CHANNEL } from "../src/lib/change-listener.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { PgBus } from "../src/lib/realtime/bus.ts";
import { EVENTS_CHANNEL, publish } from "../src/lib/realtime/events.ts";
import { isLive } from "../src/lib/realtime/presence.ts";
import { sessionCookieName, sessionDigest, sessionToken } from "../src/lib/security.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_realtime_test";
const db = createDb(databaseUrl.href);
const config = readConfig({ ...process.env, DATABASE_URL: databaseUrl.href });
const mailer = { async sendCode() {}, async sendNotice() {} };
const cookie = (token: string) => `${sessionCookieName(config.PUBLIC_ORIGIN)}=${token}`;

/** One API replica: its own LISTEN connection and hub. */
function replica() {
  const bus = new PgBus(databaseUrl.href, [GATEWAY_CHANNEL, EVENTS_CHANNEL], {
    log: () => undefined,
  });
  bus.start();
  const api = createApp({
    db,
    config,
    mailer,
    bus,
    realtime: { heartbeatMs: 200, maxPerUser: 3, presenceMs: 100, revalidateMs: 300 },
  });
  return { bus, api };
}

type Frame = { id?: string; event?: string; data?: string; comment?: string };

/** An open stream: frames as they arrive, and a way to wait for one. */
async function open(api: ReturnType<typeof replica>["api"], token: string, lastEventId?: string) {
  const controller = new AbortController();
  const response = await api.request("/api/v1/events", {
    headers: {
      cookie: cookie(token),
      "sec-fetch-site": "same-origin",
      ...(lastEventId ? { "last-event-id": lastEventId } : {}),
    },
    signal: controller.signal,
  });
  if (response.status !== 200)
    throw new Error(`stream refused: ${response.status} ${await response.text()}`);
  assert.match(response.headers.get("content-type") ?? "", /text\/event-stream/);
  const frames: Frame[] = [];
  let ended = false;
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  void (async () => {
    let buffer = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let cut: number;
        while ((cut = buffer.indexOf("\n\n")) >= 0) {
          const block = buffer.slice(0, cut);
          buffer = buffer.slice(cut + 2);
          const frame: Frame = {};
          for (const line of block.split("\n")) {
            if (line.startsWith(":")) frame.comment = line.slice(1).trim();
            else if (line.startsWith("id:")) frame.id = line.slice(3).trim();
            else if (line.startsWith("event:")) frame.event = line.slice(6).trim();
            else if (line.startsWith("data:")) frame.data = line.slice(5).trim();
          }
          frames.push(frame);
        }
      }
    } catch {
      // Aborted.
    }
    ended = true;
  })();
  const events = () => frames.filter((frame) => frame.event);
  // The response starts before the hub registers the stream; `: ready` says it is subscribed.
  // Generous waits: CI runs steps in parallel, so a busy machine is slow, not wrong. Latency has its own check.
  const readyBy = Date.now() + 10_000;
  while (!frames.some((frame) => frame.comment === "ready")) {
    if (ended || Date.now() > readyBy) throw new Error("stream never became ready");
    await pause(5);
  }
  return {
    frames,
    events,
    get ended() {
      return ended;
    },
    async next(match: (frame: Frame) => boolean, what: string, timeoutMs = 10_000) {
      const deadline = Date.now() + timeoutMs;
      for (;;) {
        const found = frames.find(match);
        if (found) return found;
        if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
        await pause(10);
      }
    },
    close: () => controller.abort(),
  };
}

async function person(roles: string[]) {
  const suffix = randomUUID().slice(0, 8);
  const user = await db.user.create({
    data: {
      username: `rt-${suffix}`,
      email: `rt-${suffix}@example.test`,
      displayName: `RT ${suffix}`,
      status: "ACTIVE",
      roles: { create: roles.map((key) => ({ role: { connect: { key } } })) },
    },
  });
  const token = sessionToken();
  const session = await db.session.create({
    data: {
      factor: "PASSKEY",
      userId: user.id,
      tokenHash: sessionDigest(token),
      authMethod: "PASSKEY",
      expiresAt: new Date(Date.now() + 3_600_000),
    },
  });
  return { user, token, session };
}

const a = replica();
const b = replica();
const streams: { close(): void }[] = [];
try {
  for (const key of ["member", "admin"])
    await db.role.upsert({ where: { key }, update: {}, create: { key, label: key } });
  const alice = await person(["member"]);
  const bob = await person(["member", "admin"]);
  const until = async (check: () => boolean, what: string) => {
    const deadline = Date.now() + 10_000;
    while (!check()) {
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await pause(10);
    }
  };
  await until(() => a.bus.listening && b.bus.listening, "both listeners");

  // Only the person's own browser session, from this origin.
  assert.equal((await b.api.request("/api/v1/events")).status, 401, "no session");
  const crossSite = await b.api.request("/api/v1/events", {
    headers: { cookie: cookie(alice.token), "sec-fetch-site": "cross-site" },
  });
  assert.equal(crossSite.status, 403, "another site cannot open it");
  const foreign = await b.api.request("/api/v1/events", {
    headers: { cookie: cookie(alice.token), origin: "https://evil.example" },
  });
  assert.equal(foreign.status, 403, "another origin cannot open it");
  const bearer = await b.api.request("/api/v1/events", {
    headers: { authorization: "Bearer hl_x" },
  });
  assert.equal(bearer.status, 401, "CLI tokens do not open it");

  // Alice listens on replica B, Bob on replica A.
  const aliceOnB = await open(b.api, alice.token);
  const bobOnA = await open(a.api, bob.token);
  streams.push(aliceOnB, bobOnA);

  // An event committed through replica A reaches Alice's stream on replica B.
  const started = Date.now();
  await db.$transaction(async (tx) => {
    await publish(tx, {
      kind: "notifications",
      audience: { userIds: [alice.user.id] },
      data: { type: "new" },
    });
  });
  const got = await aliceOnB.next((frame) => frame.event === "notifications", "alice's event");
  const crossMs = Date.now() - started;
  assert.deepEqual(JSON.parse(got.data!), { type: "new" });
  assert.ok(got.id && /^\d+$/.test(got.id), "events carry their id");
  assert.ok(crossMs < 1_000, `crossed replicas in ${crossMs} ms`);

  // Filtering: a role audience reaches only role holders; everyone reaches both.
  await publish(db, { kind: "attention", audience: { roles: ["admin"] }, data: {} });
  await bobOnA.next((frame) => frame.event === "attention", "bob's role event");
  await publish(db, {
    kind: "announcements",
    audience: { everyone: true },
    data: { id: randomUUID() },
  });
  await aliceOnB.next((frame) => frame.event === "announcements", "alice's broadcast");
  await bobOnA.next((frame) => frame.event === "announcements", "bob's broadcast");
  assert.ok(!aliceOnB.events().some((frame) => frame.event === "attention"), "not for alice");
  assert.ok(
    !bobOnA.events().some((frame) => frame.event === "notifications"),
    "alice's notification never reached bob",
  );

  // A rolled-back write publishes nothing.
  await db
    .$transaction(async (tx) => {
      await publish(tx, { kind: "setup", audience: { userIds: [alice.user.id] }, data: {} });
      throw new Error("rollback");
    })
    .catch(() => undefined);
  await pause(300);
  assert.ok(!aliceOnB.events().some((frame) => frame.event === "setup"), "no event after rollback");

  // Heartbeats keep an idle stream open.
  await aliceOnB.next((frame) => frame.comment === "ping", "a heartbeat");

  // Presence: an open stream marks its session live.
  assert.equal(await isLive(db, alice.session.id), true, "alice has the app open");

  // Resume on the other replica after the last id seen: the missed event, nothing else.
  const lastSeen = aliceOnB.events().at(-1)!.id!;
  aliceOnB.close();
  await publish(db, { kind: "setup", audience: { userIds: [alice.user.id] }, data: {} });
  const resumed = await open(a.api, alice.token, lastSeen);
  streams.push(resumed);
  await resumed.next((frame) => frame.event === "setup", "the missed event");
  assert.equal(
    resumed.events().filter((frame) => frame.event === "announcements").length,
    0,
    "events before Last-Event-ID are not replayed",
  );
  // An id from before the kept events: refetch everything.
  await db.realtimeEvent.deleteMany({ where: { id: { lte: BigInt(lastSeen) } } });
  const resync = await open(b.api, alice.token, "1");
  streams.push(resync);
  await resync.next((frame) => frame.event === "resync", "a resync");

  // At most three streams per person per replica here: the oldest gives way.
  const tabs: Awaited<ReturnType<typeof open>>[] = [];
  for (let index = 0; index < 3; index++) tabs.push(await open(b.api, bob.token));
  streams.push(...tabs);
  const fourth = await open(b.api, bob.token);
  streams.push(fourth);
  await tabs[0]!.next((frame) => frame.event === "replaced", "the oldest tab replaced");
  await until(() => tabs[0]!.ended, "the oldest tab to close");
  assert.ok(!tabs[1]!.ended && !fourth.ended);

  // A revoked sign-in ends its streams at the next check.
  await db.session.update({ where: { id: alice.session.id }, data: { revokedAt: new Date() } });
  await until(() => resumed.ended && resync.ended, "alice's streams to end");
  assert.equal(await isLive(db, alice.session.id), false, "a revoked session is not live");

  console.log(
    `realtime: crossed replicas in ${crossMs} ms; filtered, heartbeat, resume, cap, revoke`,
  );
} finally {
  for (const stream of streams) stream.close();
  await Promise.all([a.bus.stop(), b.bus.stop()]);
  await db.$disconnect();
  // Hub timers are unref'd; nothing else keeps the process alive.
  setTimeout(() => process.exit(process.exitCode ?? 0), 100).unref();
}
