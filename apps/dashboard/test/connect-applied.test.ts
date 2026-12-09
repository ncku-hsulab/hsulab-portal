import { expect, test } from "bun:test";
import { followApplied, type Applied } from "../src/features/connect/api/client";
import { SLOW_APPLY_MS } from "../src/features/connect/signing/live-applied";
import type { EventDataByKind, EventHandler, EventKind } from "../src/lib/realtime/kinds";

/** The parts of EventStream the result screen uses, driven by hand. */
function fakeStream(connected = true) {
  const handlers = new Map<EventKind, Set<EventHandler<EventKind>>>();
  const status = new Set<(connected: boolean, reconnected: boolean) => void>();
  const stream = {
    connected,
    subscribe<K extends EventKind>(kind: K, handler: EventHandler<K>) {
      const set = handlers.get(kind) ?? new Set();
      set.add(handler as EventHandler<EventKind>);
      handlers.set(kind, set);
      return () => set.delete(handler as EventHandler<EventKind>);
    },
    onStatus(listener: (connected: boolean, reconnected: boolean) => void) {
      status.add(listener);
      return () => status.delete(listener);
    },
    emit<K extends EventKind>(kind: K, data: EventDataByKind[K]) {
      for (const handler of handlers.get(kind) ?? []) handler(data as never, { id: "1" });
    },
    setStatus(next: boolean, reconnected = false) {
      stream.connected = next;
      for (const listener of status) listener(next, reconnected);
    },
    listeners: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0) + status.size,
  };
  return stream;
}

/** Timers run by hand: nothing fires unless the test says so. */
function fakeTimers() {
  const timers = new Map<number, { run: () => void; ms: number }>();
  let next = 0;
  return {
    setTimer: (run: () => void, ms: number) => (timers.set(++next, { run, ms }), next),
    clearTimer: (timer: unknown) => void timers.delete(timer as number),
    fire(ms: number) {
      for (const [key, timer] of [...timers]) {
        if (timer.ms !== ms) continue;
        timers.delete(key);
        timer.run();
      }
    },
    pending: () => [...timers.values()].map((timer) => timer.ms),
  };
}

const sent: Applied = { version: 7, applied: "sent", machineId: "m1" };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

test("the result completes on the machine's connect event, with one read before it", async () => {
  const stream = fakeStream();
  const timers = fakeTimers();
  const reads: number[] = [];
  let reported = false;
  const read = async (_machine: string, version: number) => {
    reads.push(version);
    return { version, applied: reported ? "machine" : "sent", machineId: "m1" } as Applied;
  };
  let result: Applied | null = null;
  void followApplied(sent, { stream, read, ...timers }).then((state) => (result = state));
  await flush();
  // One read after subscribing (a report that came before it), then nothing on a timer.
  expect(reads).toHaveLength(1);
  expect(timers.pending()).toEqual([120_000]);
  // Another machine's change is not read.
  stream.emit("connect", { machineId: "m2", kinds: ["policy"] });
  await flush();
  expect(reads).toHaveLength(1);
  // The daemon reports; the relay posts it at once and Portal sends the event.
  reported = true;
  stream.emit("connect", { machineId: "m1", kinds: ["policy", "state"] });
  await flush();
  expect(reads).toHaveLength(2);
  expect(result).toEqual({ version: 7, applied: "machine", machineId: "m1" });
  // Done: no subscription and no timer left behind.
  expect(stream.listeners()).toBe(0);
  expect(timers.pending()).toEqual([]);
});

test("a report that arrived before the subscription completes at once", async () => {
  const stream = fakeStream();
  const read = async (_machine: string, version: number) =>
    ({ version, applied: "machine", machineId: "m1" }) as Applied;
  expect((await followApplied(sent, { stream, read, ...fakeTimers() })).applied).toBe("machine");
});

test("the stream down: the machine is read on a slow timer until it is back", async () => {
  const stream = fakeStream(false);
  const timers = fakeTimers();
  let reads = 0;
  let state: Applied["applied"] = "sent";
  const read = async (_machine: string, version: number) => {
    reads++;
    return { version, applied: state, machineId: "m1" } as Applied;
  };
  let result: Applied | null = null;
  void followApplied(sent, { stream, read, offlineReadMs: 5_000, ...timers }).then(
    (next) => (result = next),
  );
  await flush();
  expect(reads).toBe(1);
  timers.fire(5_000);
  await flush();
  expect(reads).toBe(2);
  // Back up after a gap: read once, and the timer stops.
  stream.setStatus(true, true);
  timers.fire(5_000);
  await flush();
  expect(reads).toBe(4);
  expect(timers.pending()).toEqual([120_000]);
  // The machine went offline meanwhile: 上線後生效.
  state = "queued";
  stream.emit("connect", { machineId: "m1", kinds: ["state"] });
  await flush();
  expect(result!.applied).toBe("queued");
});

test("the limit and an abort end it quietly as sent", async () => {
  const timers = fakeTimers();
  const read = async () => null;
  const limited = followApplied(sent, { stream: fakeStream(), read, ...timers });
  timers.fire(120_000);
  expect(await limited).toEqual(sent);
  const stop = new AbortController();
  const aborted = followApplied(sent, {
    stream: fakeStream(),
    read,
    signal: stop.signal,
    ...timers,
  });
  stop.abort();
  expect(await aborted).toEqual(sent);
});

test("the slow note shows after 5 s", () => {
  expect(SLOW_APPLY_MS).toBe(5_000);
});
