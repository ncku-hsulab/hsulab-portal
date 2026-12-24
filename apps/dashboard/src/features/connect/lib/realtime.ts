import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { eventStream, type EventStream } from "@/lib/realtime/event-stream";
import type { ConnectChangeKind } from "@/lib/realtime/kinds";
import { getMachine } from "../api/client";
import type { Machine, MachineDetail } from "../api/types";

/**
 * Connect pages refetch when a machine changes (realtime kind `connect`, P8): Connect names who
 * may see the machine, Portal tells their open tabs which machine and which parts changed, and
 * the queries reading those parts are invalidated. Only queries on screen refetch; the rest go
 * stale and refetch when next shown. A reconnect or `resync` refetches every Connect query,
 * since a change may have been missed in between.
 *
 * A machine already in a list on screen is read alone (GET /machines/{id}) and patched into the
 * lists and its own query, instead of refetching every list for one machine's change.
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
  /** Reads one machine for a patch (GET /machines/{id}). */
  readMachine?: (machineId: string) => Promise<MachineDetail>;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
};

/**
 * Feeds `connect` events into React Query, gathering them for `delayMs` and invalidating each
 * key once. Returns the function that disconnects it.
 */
type MachineList = { items: Machine[] };
type BridgeClient = Pick<QueryClient, "invalidateQueries"> &
  Partial<Pick<QueryClient, "getQueryCache" | "setQueriesData" | "setQueryData">>;

const LIST: QueryKey = [ROOT, "machines"];
const listed = (data: unknown, machineId: string) =>
  Array.isArray((data as MachineList | undefined)?.items) &&
  (data as MachineList).items.some((item) => item.id === machineId);

export function bridgeConnectQueries(
  stream: Pick<EventStream, "subscribe" | "onStatus">,
  client: BridgeClient,
  {
    delayMs = 250,
    readMachine = (machineId) => getMachine(machineId),
    setTimer = (run, ms) => setTimeout(run, ms),
    clearTimer = (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
  }: ConnectRealtimeOptions = {},
): () => void {
  const pending = new Map<string, QueryKey>();
  /** Machines changed in this batch, and whether one was removed. */
  const machines = new Map<string, boolean>();
  let timer: unknown = null;
  let closed = false;
  /** A list on screen shows this machine: it can be patched instead of refetched. */
  const shownInList = (machineId: string) =>
    client
      .getQueryCache?.()
      .findAll({ queryKey: LIST })
      .some((query) => query.getObserversCount() > 0 && listed(query.state.data, machineId)) ??
    false;
  const patch = async (machineId: string) => {
    try {
      const detail = await readMachine(machineId);
      if (closed) return;
      client.setQueriesData?.<MachineList>({ queryKey: LIST }, (data) =>
        data && listed(data, machineId)
          ? {
              ...data,
              items: data.items.map((item) =>
                item.id === machineId ? { ...item, ...pickMachine(detail, item) } : item,
              ),
            }
          : data,
      );
      client.setQueryData?.([ROOT, "machine", machineId], detail);
    } catch {
      if (closed) return;
      void client.invalidateQueries({ queryKey: LIST });
      void client.invalidateQueries({ queryKey: [ROOT, "machine", machineId] });
    }
  };
  const flush = () => {
    timer = null;
    const patched = new Set<string>();
    for (const [machineId, removed] of machines)
      if (!removed && shownInList(machineId)) patched.add(machineId);
    // The lists refetch only for a machine they cannot be patched with (new, removed, not shown).
    if (patched.size > 0 && patched.size === machines.size) pending.delete(JSON.stringify(LIST));
    // Reads over many machines: any machine's change may show in them.
    if (machines.size)
      for (const queryKey of [
        [ROOT, "mesh-network"],
        [ROOT, "url-facts"],
      ])
        if (client.getQueryCache?.().findAll({ queryKey }).length)
          void client.invalidateQueries({ queryKey });
    machines.clear();
    for (const machineId of patched) pending.delete(JSON.stringify([ROOT, "machine", machineId]));
    const keys = [...pending.values()];
    pending.clear();
    for (const queryKey of keys) void client.invalidateQueries({ queryKey });
    for (const machineId of patched) void patch(machineId);
  };
  const all = () => void client.invalidateQueries({ queryKey: [ROOT] });
  const offs = [
    stream.subscribe("connect", (data) => {
      for (const key of connectKeys(data.machineId, data.kinds))
        pending.set(JSON.stringify(key), key);
      const removed = machines.get(data.machineId) ?? false;
      machines.set(data.machineId, removed || data.kinds.includes("removed"));
      if (timer === null) timer = setTimer(flush, delayMs);
    }),
    stream.subscribe("resync", all),
    stream.onStatus((connected, reconnected) => {
      if (connected && reconnected) all();
    }),
  ];
  return () => {
    closed = true;
    for (const off of offs) off();
    if (timer !== null) clearTimer(timer);
    timer = null;
    pending.clear();
    machines.clear();
  };
}

/** The list fields of a detail, keyed as the list item has them. */
function pickMachine(detail: MachineDetail, item: Machine): Partial<Machine> {
  const out: Partial<Machine> = {};
  for (const key of Object.keys(item) as (keyof Machine)[])
    if (key in detail) (out as Record<string, unknown>)[key] = detail[key];
  return out;
}

let holders = 0;
let disconnect: (() => void) | null = null;
let since: number | null = null;

/** Since when every change of a machine is heard; null while no Connect page listens. */
export const realtimeSince = () => since;

/**
 * Keeps the bridge connected while any Connect query is mounted (useConnect), so pages that show
 * no Connect data hold no subscription. Returns the release function.
 */
export function retainConnectRealtime(client: QueryClient): () => void {
  holders++;
  if (!disconnect) {
    disconnect = bridgeConnectQueries(eventStream, client);
    since = Date.now();
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holders--;
    if (holders === 0) {
      disconnect?.();
      disconnect = null;
      since = null;
    }
  };
}
