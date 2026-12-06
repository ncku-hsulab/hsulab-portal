import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { eventStream, type EventStream } from "@/lib/realtime/event-stream";
import type { ConnectChangeKind } from "@/lib/realtime/kinds";

/**
 * Connect pages refetch when a machine changes (realtime kind `connect`, P8): Connect names who
 * may see the machine, Portal tells their open tabs which machine and which parts changed, and
 * the queries reading those parts are invalidated. Only queries on screen refetch; the rest go
 * stale and refetch when next shown. A reconnect or `resync` refetches every Connect query,
 * since a change may have been missed in between.
 */

/** Every Connect query key starts with this (useConnect). */
const ROOT = "connect";

/** The queries one machine's change makes stale. Pure, for tests. */
export function connectKeys(machineId: string, kinds: readonly ConnectChangeKind[]): QueryKey[] {
  const keys: QueryKey[] = [
    // Lists (mine, all) and the machine itself show every kind in some form.
    [ROOT, "machines"],
    [ROOT, "machine", machineId],
    // A rename or a removal moves the name → id lookup.
    [ROOT, "by-name"],
  ];
  for (const kind of new Set(kinds)) {
    switch (kind) {
      case "policy":
        keys.push([ROOT, "versions", machineId]);
        break;
      case "access":
        keys.push([ROOT, "key-grants"], [ROOT, "revoke-preview"], [ROOT, "deletion", machineId]);
        break;
      case "requests":
        keys.push([ROOT, "requests"], [ROOT, "request"]);
        break;
      case "accounts":
        keys.push(
          [ROOT, "local-accounts", machineId],
          [ROOT, "account-confirmation", machineId],
          [ROOT, "deletion", machineId],
        );
        break;
      case "removed":
        keys.push([ROOT, "requests"], [ROOT, "key-grants"], [ROOT, "deletion", machineId]);
        break;
      case "state":
      case "services":
        break;
    }
  }
  return keys;
}

export type ConnectRealtimeOptions = {
  /** How long events are gathered before one invalidation (a burst of machines, a policy apply). */
  delayMs?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

/**
 * Feeds `connect` events into React Query, gathering them for `delayMs` and invalidating each
 * key once. Returns the function that disconnects it.
 */
export function bridgeConnectQueries(
  stream: Pick<EventStream, "subscribe" | "onStatus">,
  client: Pick<QueryClient, "invalidateQueries">,
  {
    delayMs = 250,
    setTimer = (run, ms) => setTimeout(run, ms),
    clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  }: ConnectRealtimeOptions = {},
): () => void {
  const pending = new Map<string, QueryKey>();
  let timer: unknown = null;
  const flush = () => {
    timer = null;
    const keys = [...pending.values()];
    pending.clear();
    for (const queryKey of keys) void client.invalidateQueries({ queryKey });
  };
  const all = () => void client.invalidateQueries({ queryKey: [ROOT] });
  const offs = [
    stream.subscribe("connect", (data) => {
      for (const key of connectKeys(data.machineId, data.kinds))
        pending.set(JSON.stringify(key), key);
      if (timer === null) timer = setTimer(flush, delayMs);
    }),
    stream.subscribe("resync", all),
    stream.onStatus((connected, reconnected) => {
      if (connected && reconnected) all();
    }),
  ];
  return () => {
    for (const off of offs) off();
    if (timer !== null) clearTimer(timer);
    timer = null;
    pending.clear();
  };
}

let holders = 0;
let disconnect: (() => void) | null = null;

/**
 * Keeps the bridge connected while any Connect query is mounted (useConnect), so pages that show
 * no Connect data hold no subscription. Returns the release function.
 */
export function retainConnectRealtime(client: QueryClient): () => void {
  holders++;
  disconnect ??= bridgeConnectQueries(eventStream, client);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders--;
    if (holders === 0) {
      disconnect?.();
      disconnect = null;
    }
  };
}
