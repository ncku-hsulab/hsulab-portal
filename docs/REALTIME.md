# Realtime events (Portal)

Open pages learn about changes as they happen: a new notification, a sign-in approval request,
a count that moved. The events say only _what_ changed (a kind and an id); the page fetches
the details through the normal authorized API, so the channel never carries data a person could
not already read.

## Shape

```
 write (tx) ── events.publish(tx, event) ── INSERT "RealtimeEvent" ──┐ commit
                                                                     ▼
                                       trigger: pg_notify('hsulab_events', id)
                                                                     │
          ┌──────────────────────────── every API replica ───────────┴──────────────┐
          │ PgBus (one dedicated LISTEN connection, shared with the gateway wake-up) │
          │   └─ EventHub: reads new rows once per replica, filters per connection   │
          │        └─ SSE connections: GET /api/v1/events (session, same-origin)     │
          └──────────────────────────────────────────────────────────────────────────┘
                                                                     │
 browser tab: EventStream (one per tab) ── subscribe(kind) / topic → query keys (React Query)
```

### Modules (API)

| Module                             | Responsibility                                                                                                                                                                                           | Depends on              |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| `lib/realtime/bus.ts` — `PgBus`    | The process's one LISTEN connection: `subscribe(channel, topic, handler)`, `listening`, reconnect with backoff and heartbeat. Replaces `lib/change-listener.ts` (the gateway wake-up is one subscriber). | `pg`                    |
| `lib/realtime/events.ts`           | The typed event catalog (`RealtimeEvent` union, audiences) and `publish(tx, event)`.                                                                                                                     | Prisma client type only |
| `lib/realtime/hub.ts` — `EventHub` | On a notification (or a reconnect), reads rows after the last id it saw; hands each to the connections whose viewer may see it. Holds per-user connection counts.                                        | `PgBus`, `Db`           |
| `lib/realtime/presence.ts`         | `isLive(db, sessionId)`: whether a session holds a stream (any replica).                                                                                                                                 | `Db`                    |
| `features/realtime/routes.ts`      | `GET /api/v1/events`: auth, cap, replay, heartbeat, cleanup.                                                                                                                                             | hub, auth               |

Each module depends on an interface, not on the next one's internals (`EventSource` for the hub,
`ChangeSource` for the gateway watchers), so tests run them with fakes and the listener can be
swapped without touching features.

### Events

```ts
type Audience =
  | { userIds: string[] }        // these people
  | { roles: string[] }          // anyone holding one of these roles (checked at delivery)
  | { everyone: true };          // every signed-in person

type RealtimeEvent =
  | { kind: "notifications"; data: { type: "new" | "read"; id?: string } }
  | { kind: "announcements"; data: { id: string } }
  | { kind: "signin-approval"; data: { type: "request" | "closed"; id: string } }
  | { kind: "attention"; data: Record<string, never> }   // the attention / setup counts moved
  | { kind: "setup"; data: Record<string, never> }
  | { kind: "connect"; data: { machineId: string; kinds: ConnectChangeKind[] } };

publish(tx: Prisma.TransactionClient | Db, event: RealtimeEvent & { audience: Audience }): Promise<void>
```

`publish` inserts one `RealtimeEvent` row (id is a `bigserial`, so ids are ordered across
replicas). A statement trigger runs `pg_notify('hsulab_events', '')`; NOTIFY is delivered at
commit and dropped on rollback, so subscribers never see an event for a write that did not
happen. The payload carries nothing: each replica reads rows after the last id it delivered, in
one query, however many tabs are open.

**Connect machines (`connect`, 2026-12-06).** HsuLab Connect posts which machines changed and who
may see each (P8, `docs/CONNECT-BRIDGE.md`); Portal publishes one `connect` event per change to
those people, their roles and the administrators. `kinds`: `state` (online, transport, daemon
version, inventory, name), `policy` (accepted or applied version), `services`, `access` (grants,
reductions), `requests`, `accounts` (local accounts), `removed`. Connect merges a burst per machine
and sends at most one request a second. The dashboard's Connect feature
(`features/connect/lib/realtime.ts`) maps the kinds to its queries, gathers events for 250 ms,
and invalidates once; while the stream is down, Connect pages poll every 30 s instead, and a
reconnect or `resync` refetches every Connect query.

### `GET /api/v1/events`

- **Auth:** the session cookie (same rule as every API call), a same-origin request
  (`Sec-Fetch-Site` / `Origin`), no recovery-only sessions. The session is re-checked on every
  delivery and every 5 minutes; a revoked session ends the stream.
- **Filtering on the server:** a connection receives an event only if its user is in `userIds`,
  holds one of `roles` (read at delivery time, so a role change applies at once), or the event is
  for `everyone`.
- **Wire format:** `id: <row id>`, `event: <kind>`, `data: <json>`. A `: ping` comment every
  25 s keeps Cloudflare (100 s idle) and the k8s Service from closing it. No other work happens
  for an idle connection. A `: ready` comment follows once the hub has registered the stream: from
  then on it receives every event and counts toward the per-person cap (the response itself starts
  before that).
- **Resume:** `Last-Event-ID` replays rows after that id (from the table, so any replica can
  serve it) if they are within the replay window (10 minutes, 500 rows). Older or unknown: one
  `resync` event, and the client refetches everything it shows.
- **Cap:** 10 streams per person per replica; the 11th closes the oldest one with a `replaced`
  event. Closed connections are removed on `abort`.
- **Presence:** each replica writes `Session.streamSeenAt = now()` for all its open streams in
  one UPDATE every 60 s (and on connect). `isLive(db, sessionId)` is `streamSeenAt > now() - 3
min`.

### Failure modes

| Failure                                    | Effect                               | Recovery                                                                                                           |
| ------------------------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| A replica's LISTEN connection drops        | That replica misses NOTIFYs          | On reconnect the hub reads rows after its last id (nothing lost); the gateway watchers poll every 200 ms meanwhile |
| A replica restarts or is drained           | Its streams end                      | The browser reconnects (backoff, jitter), maybe to the other replica, and resumes with `Last-Event-ID`             |
| The client was away longer than the window | Gap too big                          | `resync`: the client invalidates everything                                                                        |
| Database down                              | No events, no API                    | The client backs off; the slow poll (and the API) recover with it                                                  |
| A rolled-back transaction                  | No event                             | NOTIFY and the row are rolled back together                                                                        |
| Many tabs                                  | Bounded at 10 per person per replica | Oldest replaced                                                                                                    |

Nothing assumes affinity: the event id is global and the table is shared, so a reconnect to any
replica resumes correctly.

### Client (dashboard)

`lib/realtime/event-stream.ts`: one `EventStream` per tab. It opens only while the tab is
visible, closes after 30 s hidden, and reconnects with backoff (1 s → 30 s, jitter). It exposes:

```ts
eventStream.subscribe(kind, handler): () => void   // signing session: "signin-approval"
eventStream.connected: boolean                      // + useEventStreamConnected()
```

`lib/realtime/query-bridge.ts` maps kinds to React Query keys (`notifications` →
`["notifications", …]`, …) and invalidates them; on `resync`, and on every reconnect (a late-committing event may have
been missed), it invalidates all of them. `useEventStream()` is mounted once in the signed-in
shell; features use `useRealtimeEvent(kind, handler)`. The
bell drops its 60 s poll while the stream is connected and polls every 60 s only while it is
down.

## Retention

`RealtimeEvent` rows exist only for `Last-Event-ID` resume (10 minutes). The hourly retention
job deletes rows older than 15 minutes in batches (`pruneHistory`, indexed on `createdAt`), so
the table holds at most a little over an hour of events and never grows with time.

The table is `UNLOGGED` (no WAL, so publishing adds no fsync of its own): crash recovery empties
it, and a page resuming against an empty table gets `resync`. Its id sequence stays logged, so
ids keep growing across a crash and no replica or page ever sees an id go back.

## Background jobs

The same `PgBus` session serves the shared background jobs (`lib/schedule.ts`, wired in
`server.ts`):

- **One replica at a time.** Before each run a job takes a session advisory lock
  (`pg_try_advisory_lock`, key `job:<name>`) on the bus connection and keeps it; the other replica
  skips its turns. A replica that stops, dies or loses the connection frees the lock, and the other
  takes the job at its next turn. While the connection is down a job runs without the lock, as it
  did before. Per-process jobs (directory usage counters) are not locked.
- **Wake on a topic.** Triggers notify `hsulab_jobs` with a topic, at commit:
  `notification-delivery` (a `NotificationDelivery` insert) and `nas` (a `User` change NAS reads:
  status, NAS tier, username, email, opt-in). The job runs at once on whichever replica holds it;
  its timer (60 s) only covers retries, expired leases and periodic checks, and drops to 15 s while
  the listener is down.
- **Connect directory (P1).** `ConnectDirectoryState.generation` notifies `connect-directory` on
  `hsulab_gateway`. Each replica caches the generation (`CachedGeneration`) and drops it on that
  notification, with a 30 s safety re-read, so P1 long polls no longer read it every 200 ms.

## Why PostgreSQL LISTEN/NOTIFY, not Redis

- Every event already comes from a PostgreSQL transaction; NOTIFY is transactional, so "event
  after commit, none on rollback" is free. With Redis, publish-after-commit needs an outbox anyway.
- Two replicas and a few hundred people: one LISTEN connection per replica and one indexed read
  per event per replica. NOTIFY handles thousands per second; we expect a few per minute.
- No new stateful service to run, back up, secure and monitor in K3s.

Redis (or NATS) becomes worth it when one of these holds: tens of replicas, or events
per second in the thousands, so the per-event read and the NOTIFY queue on the primary matter;
payloads that must carry data (NOTIFY is limited to 8 kB); fan-out between services that do not
share the database; or a pooler in transaction mode (PgBouncer) in front of PostgreSQL, which
cannot hold a LISTEN.

## Website

The website re-implements the same design in TanStack Start with its own PostgreSQL, table,
channel and endpoint; booking invitations, accept, decline, cancel, reschedule and calendar
changes are its kinds.
