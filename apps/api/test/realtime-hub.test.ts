import assert from "node:assert/strict";
import test from "node:test";
import type { Db } from "../src/lib/db.ts";
import type { NotificationBus } from "../src/lib/realtime/bus.ts";
import { EventHub, type Frame } from "../src/lib/realtime/hub.ts";
import type { StoredEvent } from "../src/lib/realtime/events.ts";

type Where = {
  id?: { gt?: bigint; lte?: bigint };
  createdAt?: { gt?: Date };
};

/** An in-memory realtimeEvent table with the three reads the hub makes. */
function fakeDb(rows: StoredEvent[]) {
  const matches = (row: StoredEvent, where: Where = {}) =>
    (where.id?.gt === undefined || row.id > where.id.gt) &&
    (where.id?.lte === undefined || row.id <= where.id.lte) &&
    (where.createdAt?.gt === undefined || row.createdAt > where.createdAt.gt);
  const sorted = (list: StoredEvent[], desc: boolean) => {
    const asc = [...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return desc ? asc.reverse() : asc;
  };
  return {
    realtimeEvent: {
      async findFirst({ orderBy }: { orderBy?: { id: "asc" | "desc" } }) {
        const ordered = sorted(rows, orderBy?.id === "desc");
        return ordered[0] ? { id: ordered[0].id } : null;
      },
      async findMany({
        where,
        orderBy,
        take,
      }: {
        where?: Where;
        orderBy?: { id: "asc" | "desc" };
        take?: number;
      }) {
        const ordered = sorted(
          rows.filter((row) => matches(row, where)),
          orderBy?.id === "desc",
        );
        return take === undefined ? ordered : ordered.slice(0, take);
      },
    },
    session: { updateMany: async () => ({ count: 0 }) },
  } as unknown as Db;
}

const bus = {
  subscribe: () => () => undefined,
  onConnectionChange: () => () => undefined,
} as unknown as NotificationBus;

const timeout = (ms: number) =>
  new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), ms).unref());

test("a burst of more than 500 events drains completely and the read ends", async () => {
  const now = Date.parse("2026-12-09T10:00:00Z");
  const rows: StoredEvent[] = [];
  const hub = new EventHub(fakeDb(rows), bus, { now: () => now });
  const frames: Frame[] = [];
  const stop = await hub.connect(
    { userId: "u1", sessionId: "s1", roles: [] },
    { send: (frame) => void frames.push(frame), close: () => undefined },
  );
  await hub.drain();
  // 1,200 events, all inside the look-back window: the pages must advance, not repeat.
  for (let id = 1; id <= 1200; id++)
    rows.push({
      id: BigInt(id),
      kind: "test.burst",
      userIds: [],
      roles: [],
      everyone: true,
      data: {},
      createdAt: new Date(now - 1000),
    });
  const outcome = await Promise.race([hub.drain(), timeout(3000)]);
  assert.notEqual(outcome, "timeout", "the drain must end, not loop on the same page");
  const delivered = frames.flatMap((frame) => ("id" in frame ? [frame.id] : []));
  assert.equal(delivered.length, 1200);
  assert.equal(delivered[0], "1");
  assert.equal(delivered.at(-1), "1200");
  stop();
});

test("a stream says `: ready` once registered, and the cap replaces in registration order", async () => {
  let clock = Date.parse("2026-12-09T10:00:00Z");
  const hub = new EventHub(fakeDb([]), bus, { now: () => clock++, maxPerUser: 2 });
  const viewer = { userId: "u1", sessionId: "s1", roles: [] };
  const opened: { frames: Frame[]; closed: boolean }[] = [];
  for (let index = 0; index < 3; index++) {
    const tab = { frames: [] as Frame[], closed: false };
    opened.push(tab);
    await hub.connect(viewer, {
      send: (frame) => void tab.frames.push(frame),
      close: () => void (tab.closed = true),
    });
    // Ready before connect returns: nothing sent later can be missed by a client waiting for it.
    assert.deepEqual(tab.frames[0], { comment: "ready" });
  }
  assert.ok(opened[0]!.closed, "the first registered gives way");
  assert.ok(opened[0]!.frames.some((frame) => "event" in frame && frame.event === "replaced"));
  assert.ok(!opened[1]!.closed && !opened[2]!.closed);
  await hub.stop();
});
