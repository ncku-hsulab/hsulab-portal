import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../db.ts";

/** What can change about a Connect machine (P8); the dashboard maps each to the queries it reads. */
export const CONNECT_CHANGE_KINDS = [
  "state",
  "policy",
  "services",
  "access",
  "requests",
  "accounts",
  "removed",
] as const;

/** The channel `RealtimeEvent` inserts notify on (with an empty payload; rows carry the rest). */
export const EVENTS_CHANNEL = "hsulab_events";

/**
 * What open pages hear about. An event names what changed (a kind and at most an id); pages
 * fetch the details through the normal, authorized API. Add a kind here and to the dashboard's
 * `lib/realtime/kinds.ts`.
 */
export const eventData = {
  /** A notification arrived, or some were read or removed (the inbox and the badge). */
  notifications: z.object({ type: z.enum(["new", "read"]), id: z.uuid().optional() }),
  /** An announcement was published, changed or withdrawn. */
  announcements: z.object({ id: z.uuid() }),
  /** A sign-in waits for approval on another device, or that request was closed. */
  "signin-approval": z.object({ type: z.enum(["request", "closed"]), id: z.uuid() }),
  /** The 需要處理 count moved. */
  attention: z.object({}),
  /** The device setup checklist moved. */
  setup: z.object({}),
  /**
   * A HsuLab Connect machine changed (P8): which one and which parts. Connect names who may see
   * it; the page refetches through the Connect API, which checks access again.
   */
  connect: z.object({
    machineId: z.uuid(),
    kinds: z.array(z.enum(CONNECT_CHANGE_KINDS)).min(1).max(CONNECT_CHANGE_KINDS.length),
  }),
  /** A signed-in device of this account changed (接收登入請求). */
  sessions: z.object({}),
} as const;

export type EventKind = keyof typeof eventData;
export const eventKinds = Object.keys(eventData) as EventKind[];
export type EventData<K extends EventKind> = z.infer<(typeof eventData)[K]>;

/** Who may receive an event; checked on the server for every connection. */
export type Audience =
  | { userIds: readonly string[]; roles?: readonly string[] }
  | { roles: readonly string[] }
  | { everyone: true };

export type RealtimeEvent = {
  [K in EventKind]: { kind: K; audience: Audience; data: EventData<K> };
}[EventKind];

type Writer = Pick<Db, "realtimeEvent"> | Pick<Prisma.TransactionClient, "realtimeEvent">;

/**
 * Publishes an event. Inside a transaction it is delivered only after commit and never after a
 * rollback: the row and its NOTIFY (a statement trigger) belong to the transaction.
 */
export async function publish(tx: Writer, ...events: RealtimeEvent[]): Promise<void> {
  const rows = events.flatMap((event) => {
    const data = eventData[event.kind].parse(event.data);
    const audience = event.audience;
    const userIds = "userIds" in audience ? [...new Set(audience.userIds)] : [];
    const roles = "roles" in audience ? [...new Set(audience.roles)] : [];
    const everyone = "everyone" in audience;
    // Nobody to tell.
    if (!everyone && !userIds.length && !roles.length) return [];
    return [{ kind: event.kind, userIds, roles, everyone, data: data as Prisma.InputJsonValue }];
  });
  if (rows.length) await tx.realtimeEvent.createMany({ data: rows });
}

/** One stored event as the hub reads it. */
export type StoredEvent = {
  id: bigint;
  kind: string;
  userIds: string[];
  roles: string[];
  everyone: boolean;
  data: unknown;
  createdAt: Date;
};

/** Whether a viewer may receive this event. */
export function visibleTo(
  event: Pick<StoredEvent, "userIds" | "roles" | "everyone">,
  viewer: { userId: string; roles: readonly string[] },
): boolean {
  return (
    event.everyone ||
    event.userIds.includes(viewer.userId) ||
    event.roles.some((role) => viewer.roles.includes(role))
  );
}
