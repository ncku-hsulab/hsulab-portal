import { isLocalTestHost } from "./support/local-db.ts";
// Background jobs wake on PostgreSQL notifications and run on one replica at a time; the
// ephemeral tables are unlogged while the ids clients compare keep a logged sequence.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import { GATEWAY_CHANNEL } from "../src/lib/change-listener.ts";
import { createDb } from "../src/lib/db.ts";
import { PgBus } from "../src/lib/realtime/bus.ts";
import { every, exclusive, exclusiveOnTopic, JOBS_CHANNEL } from "../src/lib/schedule.ts";
import { DELIVERY_TOPIC } from "../src/features/notifications/delivery.ts";
import { NAS_TOPIC } from "../src/features/nas/sync.ts";
import { DIRECTORY_TOPIC } from "../src/features/connect-bridge/directory.ts";

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (!isLocalTestHost(databaseUrl.host))
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_jobs_notify_test";
const db = createDb(databaseUrl.href);
const quiet = { minBackoffMs: 50, maxBackoffMs: 200, log: () => undefined };
const busA = new PgBus(databaseUrl.href, [GATEWAY_CHANNEL, JOBS_CHANNEL], quiet);
const busB = new PgBus(databaseUrl.href, [GATEWAY_CHANNEL, JOBS_CHANNEL], quiet);

async function until(check: () => boolean | Promise<boolean>, what: string, ms = 5_000) {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await pause(10);
  }
}

/** Every payload heard on a channel of bus A. */
function heard(channel: string) {
  const payloads: string[] = [];
  busA.subscribe(channel, (payload) => payloads.push(payload));
  return payloads;
}

try {
  const persistence = await db.$queryRaw<{ name: string; persistence: string }[]>`
    SELECT relname AS name, relpersistence::text AS persistence FROM pg_class
    WHERE relname IN ('RateLimitBucket', 'RealtimeEvent', 'RealtimeEvent_id_seq',
      'PasskeyChallenge', 'GatewayProbe', 'GatewayProbeResult', 'GatewayProbe_seq_seq')
    ORDER BY relname`;
  assert.deepEqual(Object.fromEntries(persistence.map((row) => [row.name, row.persistence])), {
    GatewayProbe: "u",
    GatewayProbeResult: "u",
    GatewayProbe_seq_seq: "p",
    PasskeyChallenge: "u",
    RateLimitBucket: "u",
    RealtimeEvent: "u",
    RealtimeEvent_id_seq: "p",
  });

  busA.start();
  busB.start();
  await until(() => busA.listening && busB.listening, "both listeners");
  const jobs = heard(JOBS_CHANNEL);
  const gateway = heard(GATEWAY_CHANNEL);

  // Triggers: what each job wakes on.
  const user = await db.user.create({
    data: {
      username: `jobs-${randomUUID().slice(0, 8)}`,
      email: `${randomUUID()}@example.test`,
      displayName: "Jobs",
      status: "ACTIVE",
    },
  });
  await db.user.update({ where: { id: user.id }, data: { displayName: "Renamed" } });
  await pause(100);
  assert.equal(jobs.length, 0, "a column NAS does not read wakes nothing");
  await db.user.update({ where: { id: user.id }, data: { nasTier: "MEMBER" } });
  await until(() => jobs.includes(NAS_TOPIC), "the NAS wake on a tier change");
  jobs.length = 0;
  await db.user.update({ where: { id: user.id }, data: { status: "ACTIVE" } });
  await pause(100);
  assert.equal(jobs.length, 0, "an unchanged value wakes nothing");
  await db.user.update({ where: { id: user.id }, data: { status: "DISABLED" } });
  await until(() => jobs.includes(NAS_TOPIC), "the NAS wake on a disabled account");

  const notification = await db.notification.create({
    data: {
      recipientId: user.id,
      topic: "test.jobs",
      category: "system",
      subjectType: "test",
      subjectId: "jobs",
      url: "/",
      dedupeKey: `test.jobs:${randomUUID()}`,
    },
  });
  jobs.length = 0;
  await db.notificationDelivery.createMany({
    data: [
      { notificationId: notification.id, channel: "EMAIL" },
      { notificationId: notification.id, channel: "PUSH" },
    ],
  });
  await until(() => jobs.includes(DELIVERY_TOPIC), "the delivery wake");
  await pause(50);
  assert.equal(jobs.filter((topic) => topic === DELIVERY_TOPIC).length, 1, "one per statement");

  await db.connectDirectoryState.upsert({
    where: { id: 1 },
    create: { id: 1 },
    update: { generation: { increment: 1 } },
  });
  await db.connectDirectoryState.update({
    where: { id: 1 },
    data: { generation: { increment: 1 } },
  });
  await until(() => gateway.includes(DIRECTORY_TOPIC), "the directory wake");

  // A job on a topic runs within moments of the notification, not at its minute-long interval.
  let deliveryRuns = 0;
  const delivery = every(
    "test delivery",
    60_000,
    async () => {
      deliveryRuns++;
    },
    {
      initialDelayMs: 60_000,
      ...exclusiveOnTopic(
        { locks: busA, changes: busA.changes(JOBS_CHANNEL) },
        DELIVERY_TOPIC,
        60_000,
      ),
    },
  );
  const notified = Date.now();
  await db.notificationDelivery.deleteMany({ where: { notificationId: notification.id } });
  await db.notificationDelivery.create({
    data: { notificationId: notification.id, channel: "EMAIL" },
  });
  await until(() => deliveryRuns === 1, "the woken delivery job");
  const wakeMs = Date.now() - notified;
  await delivery.stop();

  // Two replicas: one runs a shared job, the other skips it until the holder is gone.
  const runs = { a: 0, b: 0 };
  const onA = every(
    "test shared",
    20,
    async () => {
      runs.a++;
    },
    exclusive({ locks: busA }),
  );
  await until(() => runs.a >= 2, "replica A to take the job");
  const onB = every(
    "test shared",
    20,
    async () => {
      runs.b++;
    },
    exclusive({ locks: busB }),
  );
  await pause(150);
  assert.equal(runs.b, 0, "replica B skips while A holds it");
  assert.ok(runs.a >= 4, "A keeps running it");
  await onA.stop();
  await until(() => runs.b >= 2, "replica B to take over once A let go");
  const frozen = runs.a;
  await pause(60);
  assert.equal(runs.a, frozen);

  // A replica whose connection dies frees its jobs too.
  const onA2 = every(
    "test shared",
    20,
    async () => {
      runs.a++;
    },
    exclusive({ locks: busA }),
  );
  await pause(100);
  assert.equal(runs.a, frozen, "B holds it now");
  await db.$queryRaw`SELECT pg_terminate_backend(pid) FROM pg_stat_activity
    WHERE application_name = 'portal-change-listener' AND pid <> pg_backend_pid()`;
  // Both sessions were cut; whichever reconnects and asks first takes the job, never both.
  await until(() => busA.listening && busB.listening, "both listeners to reconnect");
  await pause(200);
  const a = runs.a;
  const b = runs.b;
  await pause(100);
  assert.ok(runs.a > a !== runs.b > b, "exactly one replica runs it after the reconnect");
  await onA2.stop();
  await onB.stop();

  console.log(`a queued delivery wakes its job in ${wakeMs} ms`);
} finally {
  await busA.stop();
  await busB.stop();
  await db.$disconnect();
}
