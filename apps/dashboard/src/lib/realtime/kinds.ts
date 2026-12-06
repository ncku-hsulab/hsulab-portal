/**
 * What the server's realtime events say (apps/api/src/lib/realtime/events.ts): what changed,
 * never the details. Refetch through the normal API.
 */
export type EventDataByKind = {
  notifications: { type: "new" | "read"; id?: string };
  announcements: { id: string };
  "signin-approval": { type: "request" | "closed"; id: string };
  attention: Record<string, never>;
  setup: Record<string, never>;
  /** A HsuLab Connect machine changed; features/connect/lib/realtime.ts refetches its queries. */
  connect: { machineId: string; kinds: ConnectChangeKind[] };
  sessions: Record<string, never>;
  /** Not a server event: the stream missed too much; refetch everything shown. */
  resync: Record<string, never>;
};

export type EventKind = keyof EventDataByKind;

/** What changed about a Connect machine (CONNECT_CHANGE_KINDS on the server). */
export type ConnectChangeKind =
  | "state"
  | "policy"
  | "services"
  | "access"
  | "requests"
  | "accounts"
  | "removed";
export const eventKinds: readonly EventKind[] = [
  "notifications",
  "announcements",
  "signin-approval",
  "attention",
  "setup",
  "connect",
  "sessions",
  "resync",
];

/** `id` is the event's id ("" for `resync`). */
export type EventMeta = { id: string };
export type EventHandler<K extends EventKind> = (data: EventDataByKind[K], meta: EventMeta) => void;
