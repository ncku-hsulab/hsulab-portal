import { expect, test } from "bun:test";
import type { QueryKey } from "@tanstack/react-query";
import { bridgeConnectQueries, connectKeys } from "../src/features/connect/lib/realtime";
import type { EventDataByKind, EventHandler, EventKind } from "../src/lib/realtime/kinds";

/** The parts of EventStream the bridge uses, driven by hand. */
function fakeStream() {
  const handlers = new Map<EventKind, Set<EventHandler<EventKind>>>();
  const status = new Set<(connected: boolean, reconnected: boolean) => void>();
  return {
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
    reconnect(reconnected: boolean) {
      for (const listener of status) listener(true, reconnected);
    },
    listeners: () => [...handlers.values()].reduce((sum, set) => sum + set.size, 0) + status.size,
  };
}

function harness() {
  const stream = fakeStream();
  const invalidated: string[] = [];
  const timers: { run: () => void; live: boolean }[] = [];
  const off = bridgeConnectQueries(
    stream,
    {
      invalidateQueries: (filters?: { queryKey?: QueryKey }) => {
        invalidated.push(JSON.stringify(filters?.queryKey));
        return Promise.resolve();
      },
    },
    {
      setTimer: (run) => {
        const timer = { run, live: true };
        timers.push(timer);
        return timer;
      },
      clearTimer: (timer) => void ((timer as { live: boolean }).live = false),
    },
  );
  const fire = () => {
    for (const timer of timers.splice(0)) if (timer.live) timer.run();
  };
  return { stream, invalidated, timers, fire, off };
}

test("a machine's kinds map to the queries that show them", () => {
  const keys = (kinds: Parameters<typeof connectKeys>[1]) =>
    connectKeys("m1", kinds).map((key) => JSON.stringify(key));
  const base = ['["connect","machines"]', '["connect","machine","m1"]', '["connect","by-name"]'];
  expect(keys(["state"])).toEqual(base);
  expect(keys(["policy"])).toEqual([...base, '["connect","versions","m1"]']);
  expect(keys(["requests"])).toEqual([...base, '["connect","requests"]', '["connect","request"]']);
  expect(keys(["accounts"])).toContain('["connect","local-accounts","m1"]');
  expect(keys(["accounts"])).toContain('["connect","account-confirmation","m1"]');
  expect(keys(["access"])).toContain('["connect","key-grants"]');
});

test("a burst of events invalidates each query once, after the gathering delay", () => {
  const h = harness();
  h.stream.emit("connect", { machineId: "m1", kinds: ["state"] });
  h.stream.emit("connect", { machineId: "m1", kinds: ["state", "policy"] });
  h.stream.emit("connect", { machineId: "m2", kinds: ["state"] });
  expect(h.invalidated).toEqual([]);
  expect(h.timers.length).toBe(1);
  h.fire();
  expect(h.invalidated).toEqual([
    '["connect","machines"]',
    '["connect","machine","m1"]',
    '["connect","by-name"]',
    '["connect","versions","m1"]',
    '["connect","machine","m2"]',
  ]);
});

test("a reconnect or resync refetches every Connect query; the first open does not", () => {
  const h = harness();
  h.stream.reconnect(false);
  expect(h.invalidated).toEqual([]);
  h.stream.reconnect(true);
  expect(h.invalidated).toEqual(['["connect"]']);
  h.stream.emit("resync", {});
  expect(h.invalidated).toEqual(['["connect"]', '["connect"]']);
});

test("disconnecting drops the pending batch and every listener", () => {
  const h = harness();
  h.stream.emit("connect", { machineId: "m1", kinds: ["removed"] });
  h.off();
  h.fire();
  expect(h.invalidated).toEqual([]);
  expect(h.stream.listeners()).toBe(0);
});

test("a machine shown in a list is read alone and patched in; a new one refetches the list", async () => {
  const { QueryClient, QueryObserver } = await import("@tanstack/react-query");
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
  const listKey = ["connect", "machines", "mine"];
  let listLoads = 0;
  const observer = new QueryObserver(client, {
    queryKey: listKey,
    queryFn: () => {
      listLoads++;
      return { items: [{ id: "m1", name: "gpu1", online: false }] };
    },
  });
  const unsubscribe = observer.subscribe(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(listLoads).toBe(1);
  const stream = fakeStream();
  const reads: string[] = [];
  const timers: (() => void)[] = [];
  const off = bridgeConnectQueries(stream, client, {
    readMachine: async (machineId) => {
      reads.push(machineId);
      return { id: machineId, name: "gpu1", online: true, inventory: null } as never;
    },
    setTimer: (run) => timers.push(run),
    clearTimer: () => {},
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  stream.emit("connect", { machineId: "m1", kinds: ["state"] });
  timers.shift()!();
  await settle();
  expect(reads).toEqual(["m1"]);
  expect(listLoads).toBe(1);
  expect(client.getQueryData<{ items: { online: boolean }[] }>(listKey)!.items[0]!.online).toBe(
    true,
  );
  // List items keep only list fields.
  expect("inventory" in client.getQueryData<{ items: object[] }>(listKey)!.items[0]!).toBe(false);
  expect(client.getQueryData(["connect", "machine", "m1"])).toMatchObject({ online: true });

  // A machine the list does not have yet: the list refetches.
  stream.emit("connect", { machineId: "m9", kinds: ["state"] });
  timers.shift()!();
  await settle();
  expect(reads).toEqual(["m1"]);
  expect(listLoads).toBe(2);
  off();
  unsubscribe();
  client.clear();
});
