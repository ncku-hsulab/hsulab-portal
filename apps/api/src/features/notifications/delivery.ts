import { isAdministrator } from "../../lib/administrators.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import type { Mailer } from "../../lib/mail.ts";
import {
  every,
  exclusiveOnTopic,
  type JobCoordination,
  type ScheduledJob,
} from "../../lib/schedule.ts";
import { issueActionToken } from "./action-tokens.ts";
import { openForward } from "./forward.ts";
import { catalog, itTopic, deliveryFailing, renderStored, type Catalog } from "./catalog.ts";
import {
  createEmailChannel,
  createPushChannel,
  type Channels,
  type DeliveryOutcome,
  type OutgoingMessage,
} from "./channels.ts";
import { itRecipients, notify } from "./notify.ts";
import { isStale, nextAttempt, quietUntil } from "./schedule.ts";
import { isCategory, topicChannelEnabled, type Channel, type Topic } from "./topics.ts";
import { createPushSender, pushPublicKey } from "./web-push.ts";
import { metrics } from "../../lib/metrics.ts";

/*
 * Delivery runs after the business transaction committed (the delivery row is the
 * commitment): claimed with a lease and SKIP LOCKED so several API replicas never send the
 * same row twice, retried with backoff (1, 5, 30, 120 minutes), held back by quiet hours
 * (push only) and given up a day after the notification was created. A new row wakes the job
 * at once (a trigger notifies DELIVERY_TOPIC at commit); the timer only picks up retries and
 * the end of quiet hours, and anything a missed notification left behind.
 */

const LEASE_MS = 5 * 60_000;
/** The safety net while notifications arrive; retries are due minutes apart anyway. */
const POLL_MS = 60_000;
/** While the listener is down, new deliveries are found by polling this often. */
const UNLISTENED_POLL_MS = 15_000;
/** Notified by the `NotificationDelivery` insert trigger on the jobs channel. */
const deliveries = metrics.counter(
  "hsulab_portal_notification_deliveries_total",
  "Notification deliveries settled, by channel (email, push) and state (sent, skipped, failed, retry, wait).",
  ["channel", "state"],
);
for (const channel of ["email", "push"])
  for (const state of ["sent", "skipped", "failed", "retry", "wait"])
    deliveries.inc({ channel, state }, 0);

export const DELIVERY_TOPIC = "notification-delivery";
/** Deliveries sent at once in one pass (each may reach several devices). */
export const DELIVERY_CONCURRENCY = 8;

/** Claims due deliveries by moving their next attempt past the lease. */
async function claim(db: Db, now: Date, limit: number): Promise<string[]> {
  const until = new Date(now.getTime() + LEASE_MS);
  const rows = await db.$queryRaw<{ id: string }[]>`
    UPDATE "NotificationDelivery" SET "nextAt" = ${until}
    WHERE "id" IN (
      SELECT "id" FROM "NotificationDelivery"
      WHERE "state" = 'PENDING' AND "nextAt" <= ${now}
      ORDER BY "nextAt", "id" LIMIT ${limit} FOR UPDATE SKIP LOCKED
    ) RETURNING "id"::text AS "id"`;
  return rows.map((row) => row.id);
}

async function load(db: Db, ids: string[]) {
  return db.notificationDelivery.findMany({
    where: { id: { in: ids } },
    orderBy: [{ channel: "asc" }, { id: "asc" }],
    include: {
      notification: {
        include: {
          recipient: {
            select: {
              id: true,
              kind: true,
              email: true,
              emailVerifiedAt: true,
              status: true,
              itNotifications: true,
              roles: { select: { role: { select: { key: true } } } },
              notificationSettings: true,
              notificationPrefs: true,
              pushSubscriptions: {
                select: { id: true, endpoint: true, p256dh: true, auth: true, sessionId: true },
              },
            },
          },
        },
      },
    },
  });
}
type Delivery = Awaited<ReturnType<typeof load>>[number];

/**
 * The devices a push goes to: every subscription of the recipient except those of the sign-ins
 * that started it (`Notification.originSessionIds`, and a topic's own `skipSession` such as
 * Connect's requester), whose page already shows it. Decided here on the server, never by the
 * service worker dropping a push.
 */
export function pushTargets<Device extends { sessionId: string | null }>(
  devices: readonly Device[],
  originSessions: readonly (string | null | undefined)[],
): Device[] {
  const skip = new Set(originSessions.filter(Boolean));
  return devices.filter((device) => device.sessionId === null || !skip.has(device.sessionId));
}

export type Settled =
  | { state: "SENT" }
  | { state: "SKIPPED" | "FAILED"; code: string }
  | { state: "RETRY"; code: string; at: Date }
  | { state: "WAIT"; at: Date };

export type DeliveryOptions = {
  channels: Channels;
  topics?: Catalog;
  origin: string;
  /** Opens stored forward tokens (CONNECT_SEALING_KEY); without it forward buttons are left out. */
  forwardSecret?: string | undefined;
};

type PushButtons = Pick<OutgoingMessage, "actions" | "token" | "forward">;

/** Remote buttons: `open` always, `forward` only with an unexpired token Portal can open. */
async function remoteButtons(
  db: Db,
  notificationId: string,
  remote: NonNullable<Topic<unknown>["remoteActions"]>,
  secret: string | undefined,
  now: Date,
): Promise<{
  actions: NonNullable<PushButtons["actions"]>;
  forward: NonNullable<PushButtons["forward"]>;
}> {
  const stored =
    Object.values(remote).some((action) => action.kind === "forward") && secret
      ? await db.notificationForward.findMany({
          where: { notificationId, expiresAt: { gt: now } },
        })
      : [];
  const actions: NonNullable<PushButtons["actions"]> = [];
  const forward: NonNullable<PushButtons["forward"]> = [];
  for (const [key, action] of Object.entries(remote)) {
    if (action.kind === "open") {
      actions.push({ action: key, title: action.title, kind: "open" });
      continue;
    }
    const row = stored.find((item) => item.action === key);
    const token = row && secret ? openForward(secret, row) : null;
    if (!row || !token) continue;
    actions.push({ action: key, title: action.title, kind: "forward" });
    forward.push({ action: key, url: row.url, token, done: action.done ?? action.title });
  }
  return { actions, forward };
}

/** Decides what to do with one claimed delivery, sending it when it is due. */
async function attempt(
  db: Db,
  delivery: Delivery,
  now: Date,
  options: DeliveryOptions,
): Promise<Settled> {
  const row = delivery.notification;
  const recipient = row.recipient;
  if (isStale(row.createdAt, now))
    return delivery.attempts
      ? { state: "FAILED", code: "gave_up" }
      : { state: "SKIPPED", code: "stale" };
  if (recipient.status !== "ACTIVE") return { state: "SKIPPED", code: "inactive" };
  const settings = recipient.notificationSettings;
  const actor = row.actorId
    ? await db.user.findUnique({ where: { id: row.actorId }, select: { displayName: true } })
    : null;
  const rendered = renderStored(
    row,
    { actorName: actor?.displayName ?? null, timeZone: settings?.timeZone ?? "Asia/Taipei" },
    options.topics,
  );
  if (!rendered || !isCategory(row.category)) return { state: "SKIPPED", code: "unknown_topic" };
  const isAdmin = isAdministrator(
    recipient,
    recipient.roles.map((row) => row.role.key),
  );
  // 「IT／基礎設施人員」 switched off (or no longer an administrator) after it was queued.
  if (itTopic(rendered.topic) && !(isAdmin && recipient.itNotifications))
    return { state: "SKIPPED", code: "it_off" };
  const channel: Channel = delivery.channel === "EMAIL" ? "email" : "push";
  // Switched off after it was queued: the current choice wins.
  const saved = Object.fromEntries(
    recipient.notificationPrefs
      .filter((preference) => preference.category === row.category)
      .map((preference) => [preference.channel.toLowerCase(), preference.enabled]),
  );
  if (!topicChannelEnabled(rendered.topic, channel, saved, rendered.override))
    return { state: "SKIPPED", code: "turned_off" };
  const adapter = options.channels[delivery.channel];
  const devices = pushTargets(recipient.pushSubscriptions, [
    ...row.originSessionIds,
    rendered.skipSession,
  ]);
  // A prompt the person just started (fixed channels) is not held for quiet hours.
  if (
    adapter.respectsQuietHours &&
    !rendered.topic.fixedChannels &&
    settings?.quietStart != null &&
    settings.quietEnd != null
  ) {
    const until = quietUntil(now, {
      start: settings.quietStart,
      end: settings.quietEnd,
      timeZone: settings.timeZone,
    });
    if (until) return { state: "WAIT", at: until };
  }
  let buttons: PushButtons = {};
  const actions = rendered.topic.actions;
  if (delivery.channel === "PUSH" && actions && devices.length) {
    const context = {
      recipientId: recipient.id,
      subject: { type: row.subjectType, id: row.subjectId },
    };
    const allowed: string[] = [];
    for (const [key, action] of Object.entries(actions))
      if (await action.authorize(context)) allowed.push(key);
    if (allowed.length)
      buttons = {
        actions: allowed.map((key) => ({ action: key, title: actions[key]!.title })),
        token: await issueActionToken(db, row.id, allowed, now),
      };
  }
  const remote = rendered.topic.remoteActions;
  if (delivery.channel === "PUSH" && remote && devices.length) {
    const extra = await remoteButtons(db, row.id, remote, options.forwardSecret, now);
    if (extra.actions.length)
      buttons = {
        ...buttons,
        actions: [...(buttons.actions ?? []), ...extra.actions],
        ...(extra.forward.length ? { forward: extra.forward } : {}),
      };
  }
  const outcome: DeliveryOutcome = await adapter.send(
    {
      id: recipient.id,
      email: recipient.emailVerifiedAt ? recipient.email : null,
      devices,
    },
    {
      title: rendered.title,
      body: delivery.channel === "EMAIL" ? rendered.emailBody : rendered.body,
      path: row.url,
      url: new URL(row.url, options.origin).href,
      tag: rendered.tag,
      required:
        channel === "email" &&
        (rendered.topic.category === "security"
          ? "security"
          : rendered.override?.email === "force"
            ? "forced"
            : false),
      ...buttons,
    },
  );
  if (outcome.status === "sent") return { state: "SENT" };
  if (outcome.status === "gone") return { state: "SKIPPED", code: outcome.code };
  if (outcome.status === "failed") return { state: "FAILED", code: outcome.code };
  const at = nextAttempt(delivery.attempts + 1, row.createdAt, now, outcome.notBefore);
  return at ? { state: "RETRY", code: outcome.code, at } : { state: "FAILED", code: "gave_up" };
}

async function record(db: Db, delivery: Delivery, settled: Settled, now: Date) {
  if (settled.state === "WAIT") {
    // Quiet hours: not an attempt, only later.
    await db.notificationDelivery.update({
      where: { id: delivery.id },
      data: { nextAt: settled.at },
    });
    return;
  }
  const tried = settled.state !== "SKIPPED";
  await db.notificationDelivery.update({
    where: { id: delivery.id },
    data: {
      state: settled.state === "RETRY" ? "PENDING" : settled.state,
      ...(tried ? { attempts: { increment: 1 } } : {}),
      nextAt: settled.state === "RETRY" ? settled.at : now,
      errorCode: settled.state === "SENT" ? null : settled.code,
      ...(settled.state === "SENT" ? { sentAt: now } : {}),
    },
  });
  if (settled.state === "FAILED" && settled.code === "gave_up")
    await alertAdmins(db, delivery, now);
  // A forwarded token has done its job once the push is settled; it is not kept.
  if (delivery.channel === "PUSH")
    await db.notificationForward.deleteMany({
      where: { notificationId: delivery.notificationId },
    });
}

/** A delivery that kept failing for a day tells the administrators, once a day per channel. */
async function alertAdmins(db: Db, delivery: Delivery, now: Date) {
  if (delivery.notification.topic === deliveryFailing.key) return;
  await notify(db, deliveryFailing, {
    recipients: await itRecipients(db),
    subject: { type: "system", id: "delivery" },
    data: { channel: delivery.channel },
    dedupeKey: `system.delivery_failing:${delivery.channel}:${now.toISOString().slice(0, 10)}`,
  });
}

/**
 * One pass over up to `limit` due deliveries, `concurrency` at a time; returns how many were
 * handled per channel.
 */
export async function deliverNotifications(
  db: Db,
  options: DeliveryOptions,
  now = new Date(),
  limit = 50,
  concurrency = DELIVERY_CONCURRENCY,
): Promise<{ email: number; push: number }> {
  const counts = { email: 0, push: 0 };
  const claimed = await claim(db, now, limit);
  if (!claimed.length) return counts;
  const pending = await load(db, claimed);
  // A few at a time: one new message in a shared mailbox can mean a push for everyone who
  // reads it, and each push waits on a push service. Every delivery settles on its own.
  for (let start = 0; start < pending.length; start += concurrency)
    await Promise.all(
      pending.slice(start, start + concurrency).map(async (delivery) => {
        try {
          const settled = await attempt(db, delivery, now, options);
          await record(db, delivery, settled, now);
          deliveries.inc({
            channel: delivery.channel.toLowerCase(),
            state: settled.state.toLowerCase(),
          });
          counts[delivery.channel === "EMAIL" ? "email" : "push"]++;
        } catch {
          // The lease runs out and the delivery is tried again; no addresses or content in logs.
          process.stderr.write(`Notification ${delivery.channel.toLowerCase()} delivery failed.\n`);
        }
      }),
    );
  return counts;
}

export function createChannels(db: Db, config: Config, mailer: Mailer): Channels {
  return {
    EMAIL: createEmailChannel(config, mailer),
    PUSH: createPushChannel(db, createPushSender(config), pushPublicKey(config) !== null),
  };
}

/**
 * Sends due deliveries on one replica at a time, woken by new ones; a full batch is followed by
 * the next one right away.
 */
export function startNotificationDelivery(
  db: Db,
  config: Config,
  mailer: Mailer,
  coordination?: JobCoordination,
): ScheduledJob {
  const options = {
    channels: createChannels(db, config, mailer),
    topics: catalog,
    origin: config.PUBLIC_ORIGIN,
    forwardSecret: config.CONNECT_SEALING_KEY,
  };
  const job: ScheduledJob = every(
    "Notification delivery",
    POLL_MS,
    async () => {
      const counts = await deliverNotifications(db, options);
      if (counts.email + counts.push >= 50) job.wake();
    },
    {
      initialDelayMs: 5_000,
      ...exclusiveOnTopic(coordination, DELIVERY_TOPIC, UNLISTENED_POLL_MS),
    },
  );
  return job;
}
