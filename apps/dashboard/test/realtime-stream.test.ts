import { expect, test } from "bun:test";
import { QueryClient } from "@tanstack/react-query";
import { EventStream, type SourceLike, type Visibility } from "../src/lib/realtime/event-stream";
import { bridgeQueries } from "../src/lib/realtime/query-bridge";

class FakeSource implements SourceLike {
  readyState = 0;
  onopen: ((event: Event) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  closed = false;
  readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();
  constructor(readonly url: string) {}
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  close() {
    this.closed = true;
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  fail(fatal: boolean) {
    this.readyState = fatal ? 2 : 0;
    this.onerror?.(new Event("error"));
  }
  emit(type: string, data: unknown, id = "") {
    const event = new MessageEvent(type, { data: JSON.stringify(data), lastEventId: id });
    for (const listener of this.listeners.get(type) ?? []) listener(event);
  }
}

function harness() {
  const sources: FakeSource[] = [];
  const timers: { run: () => void; ms: number; live: boolean }[] = [];
  let hidden = false;
  const visibilityListeners = new Set<() => void>();
  const visibility: Visibility = {
    hidden: () => hidden,
    onChange(listener) {
      visibilityListeners.add(listener);
      return () => visibilityListeners.delete(listener);
    },
  };
  const stream = new EventStream({
    createSource: (url) => {
      const source = new FakeSource(url);
      sources.push(source);
      return source;
    },
    visibility,
    random: () => 0.5,
    setTimer: (run, ms) => {
      const timer = { run, ms, live: true };
      timers.push(timer);
      return timer;
    },
    clearTimer: (timer) => {
      (timer as { live: boolean }).live = false;
    },
  });
  return {
    stream,
    sources,
    latest: () => sources.at(-1)!,
    pending: () => timers.filter((timer) => timer.live),
    fire(timer: { run: () => void; live: boolean }) {
      timer.live = false;
      timer.run();
    },
    setHidden(value: boolean) {
      hidden = value;
      for (const listener of visibilityListeners) listener();
    },
  };
}

test("one stream per tab: events reach subscribers and resume after the last id", () => {
  const h = harness();
  const seen: unknown[] = [];
  h.stream.subscribe("signin-approval", (data, meta) => seen.push([data, meta.id]));
  h.stream.start();
  h.stream.start();
  expect(h.sources.length).toBe(1);
  expect(h.latest().url).toBe("/api/v1/events");
  h.latest().open();
  expect(h.stream.connected).toBe(true);
  h.latest().emit("signin-approval", { type: "request", id: "r1" }, "41");
  expect(seen).toEqual([[{ type: "request", id: "r1" }, "41"]]);

  // A refused response (401, 503): back off and reopen from the last id.
  h.latest().fail(true);
  expect(h.stream.connected).toBe(false);
  const [retry] = h.pending();
  expect(retry!.ms).toBe(1_000);
  h.fire(retry!);
  expect(h.latest().url).toBe("/api/v1/events?lastEventId=41");

  // The backoff doubles while failures continue, and resets on success.
  h.latest().fail(true);
  expect(h.pending()[0]!.ms).toBe(2_000);
  h.fire(h.pending()[0]!);
  h.latest().open();
  h.latest().fail(true);
  expect(h.pending()[0]!.ms).toBe(1_000);
});

test("a transient error leaves the browser's own retry in charge", () => {
  const h = harness();
  h.stream.start();
  h.latest().open();
  h.latest().fail(false);
  expect(h.stream.connected).toBe(false);
  expect(h.pending()).toEqual([]);
  expect(h.latest().closed).toBe(false);
  h.latest().open();
  expect(h.stream.connected).toBe(true);
});

test("closed after 30 s hidden, reopened when shown; a brief hide keeps it", () => {
  const h = harness();
  h.stream.start();
  h.latest().open();
  h.setHidden(true);
  const [hide] = h.pending();
  expect(hide!.ms).toBe(30_000);
  h.setHidden(false);
  expect(hide!.live).toBe(false);
  expect(h.latest().closed).toBe(false);

  h.setHidden(true);
  h.fire(h.pending()[0]!);
  expect(h.latest().closed).toBe(true);
  expect(h.stream.connected).toBe(false);
  h.setHidden(false);
  expect(h.sources.length).toBe(2);
  expect(h.latest().closed).toBe(false);
});

test("a hidden tab starts closed; stop closes and forgets", () => {
  const h = harness();
  h.setHidden(true);
  h.stream.start();
  expect(h.sources.length).toBe(0);
  h.setHidden(false);
  expect(h.sources.length).toBe(1);
  h.stream.stop();
  expect(h.latest().closed).toBe(true);
  h.setHidden(true);
  h.setHidden(false);
  expect(h.sources.length).toBe(1);
});

test("replaced by another tab: waits the longest backoff before trying again", () => {
  const h = harness();
  h.stream.start();
  h.latest().open();
  h.latest().emit("replaced", {});
  expect(h.latest().closed).toBe(true);
  expect(h.pending()[0]!.ms).toBe(30_000);
});

test("the bridge invalidates each kind's queries, and everything on resync or reconnect", () => {
  const h = harness();
  const client = new QueryClient();
  const invalidated: string[] = [];
  client.invalidateQueries = ((filters?: { queryKey?: unknown }) => {
    invalidated.push(JSON.stringify(filters?.queryKey));
    return Promise.resolve();
  }) as QueryClient["invalidateQueries"];
  const unbridge = bridgeQueries(h.stream, client);
  h.stream.start();
  h.latest().open();
  expect(invalidated).toEqual([]);
  h.latest().emit("notifications", { type: "new" }, "1");
  expect(invalidated).toEqual(['["notifications"]']);
  invalidated.length = 0;
  h.latest().emit("signin-approval", { type: "request", id: "x" }, "2");
  expect(invalidated).toEqual([]);
  h.latest().emit("resync", {});
  expect(invalidated.length).toBe(6);
  invalidated.length = 0;

  // A reconnect may have missed events: refetch what is shown.
  h.latest().fail(true);
  h.fire(h.pending()[0]!);
  h.latest().open();
  expect(invalidated.length).toBe(6);

  unbridge();
  invalidated.length = 0;
  h.latest().emit("notifications", { type: "read" }, "3");
  expect(invalidated).toEqual([]);
});
