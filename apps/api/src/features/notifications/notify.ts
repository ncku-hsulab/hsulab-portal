import type { NotificationChannel, Prisma } from "../../generated/prisma/client.ts";
import { administratorWhere } from "../../lib/administrators.ts";
import { publish } from "../../lib/realtime/events.ts";
import {
  itTopic,
  topicChannelEnabled,
  type Category,
  type Channel,
  type Subject,
  type Topic,
} from "./topics.ts";

/**
 * The one way features send a notification (transactional outbox). Call it inside the same
 * database transaction that changes the business state: it only writes Notification rows
 * and their pending email/push deliveries and never calls an outside service, so a rolled
 * back change sends nothing and a committed one is delivered by the delivery job.
 */

export type NotifyInput<Data> = {
  recipients: readonly string[];
  subject: Subject;
  /** Who caused it; they are not notified of their own action. */
  actorId?: string | null;
  data: Data;
  /** Idempotency: the stored key is `${dedupeKey}:${recipientId}`, so retries add nothing. */
  dedupeKey: string;
  /**
   * The sign-ins (Portal session ids) whose device started this, e.g. the browser that just
   * added a Passkey. Their own push subscriptions are left out: the page there already shows
   * the result, and a push it would only have to hide costs the device (iOS penalises silent
   * pushes). The inbox and the account's other devices still get it. Anything that is not a
   * session id (an API token's pseudo session) is ignored.
   */
  originSessions?: readonly (string | null | undefined)[];
};

const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The valid, distinct session ids of `originSessions`. */
export function originSessionIds(sessions: NotifyInput<unknown>["originSessions"]): string[] {
  return [...new Set((sessions ?? []).filter((id): id is string => !!id && SESSION_ID.test(id)))];
}

export type NotifyClient = Pick<
  Prisma.TransactionClient,
  "notification" | "notificationDelivery" | "notificationPreference" | "realtimeEvent" | "user"
>;

const toChannel: Record<NotificationChannel, Channel> = {
  INBOX: "inbox",
  EMAIL: "email",
  PUSH: "push",
};
export const toChannelEnum: Record<Channel, NotificationChannel> = {
  inbox: "INBOX",
  email: "EMAIL",
  push: "PUSH",
};

/** Saved switches for one category, per recipient. */
export async function savedPreferences(
  tx: Pick<Prisma.TransactionClient, "notificationPreference">,
  recipients: readonly string[],
  category: Category,
): Promise<Map<string, Partial<Record<Channel, boolean>>>> {
  const rows = recipients.length
    ? await tx.notificationPreference.findMany({
        where: { userId: { in: [...recipients] }, category },
        select: { userId: true, channel: true, enabled: true },
      })
    : [];
  const saved = new Map<string, Partial<Record<Channel, boolean>>>();
  for (const row of rows)
    saved.set(row.userId, { ...saved.get(row.userId), [toChannel[row.channel]]: row.enabled });
  return saved;
}

/** Writes the notifications; returns how many were new (duplicates are skipped). */
export async function notify<Data>(
  tx: NotifyClient,
  topic: Topic<Data>,
  input: NotifyInput<NoInfer<Data>>,
): Promise<number> {
  const actorId = input.actorId || null;
  let recipients = [...new Set(input.recipients)].filter((id) => id && id !== actorId);
  if (!recipients.length) return 0;
  // An IT notification exists only for the IT staff, whoever the caller listed.
  if (itTopic(topic as Topic<unknown>)) {
    const staff = new Set(await itRecipients(tx, recipients));
    recipients = recipients.filter((id) => staff.has(id));
    if (!recipients.length) return 0;
  }
  const data = topic.data.parse(input.data);
  const url = topic.url(input.subject, data);
  const saved = await savedPreferences(tx, recipients, topic.category);
  const override = topic.channels?.(data);
  const now = new Date();
  const planned = recipients.flatMap((recipientId) => {
    const on = (channel: Channel) =>
      topicChannelEnabled(topic as Topic<unknown>, channel, saved.get(recipientId), override);
    const outside = (["email", "push"] as const).filter(on);
    if (!on("inbox") && !outside.length) return [];
    return [{ recipientId, inbox: on("inbox"), outside }];
  });
  if (!planned.length) return 0;
  const origin = originSessionIds(input.originSessions);
  const created = await tx.notification.createManyAndReturn({
    data: planned.map((plan) => ({
      recipientId: plan.recipientId,
      topic: topic.key,
      category: topic.category,
      subjectType: input.subject.type,
      subjectId: input.subject.id,
      actorId,
      originSessionIds: origin,
      // Validated by the topic's schema: plain JSON.
      data: data as Prisma.InputJsonValue,
      url,
      dedupeKey: `${input.dedupeKey}:${plan.recipientId}`,
      // Inbox switched off: kept only so the outside channels have something to deliver.
      inbox: plan.inbox,
      archivedAt: plan.inbox ? null : now,
    })),
    skipDuplicates: true,
    select: { id: true, recipientId: true },
  });
  // Keyed once: a shared mailbox can notify many people in one call.
  const outsideOf = new Map(planned.map((plan) => [plan.recipientId, plan.outside]));
  const deliveries = created.flatMap((row) =>
    (outsideOf.get(row.recipientId) ?? []).map((channel) => ({
      notificationId: row.id,
      channel: channel === "email" ? ("EMAIL" as const) : ("PUSH" as const),
    })),
  );
  if (deliveries.length) await tx.notificationDelivery.createMany({ data: deliveries });
  // Open pages of the people whose inbox got one refresh their badge (after commit).
  const inboxed = new Set(planned.filter((plan) => plan.inbox).map((plan) => plan.recipientId));
  const told = [...new Set(created.map((row) => row.recipientId))].filter((id) => inboxed.has(id));
  if (told.length)
    await publish(tx, {
      kind: "notifications",
      audience: { userIds: told },
      data: { type: "new" },
    });
  return created.length;
}

/** IT notifications go to the person: 「IT／基礎設施人員」 on, an active administrator (2026-12-09). */
export function itStaffWhere(): Prisma.UserWhereInput {
  return {
    ...administratorWhere(),
    status: "ACTIVE",
    mfaRecoveryRequired: false,
    itNotifications: true,
  };
}

/**
 * The recipients of IT notifications (alerts, background jobs, automation accounts, onboarding,
 * admin security): administrators who turned on 「IT／基礎設施人員」. Being an administrator alone
 * brings none. `among` narrows to these people.
 */
export async function itRecipients(
  tx: Pick<Prisma.TransactionClient, "user">,
  among?: readonly string[],
): Promise<string[]> {
  const staff = await tx.user.findMany({
    where: { ...itStaffWhere(), ...(among ? { id: { in: [...among] } } : {}) },
    select: { id: true },
  });
  return staff.map((person) => person.id);
}

/**
 * Active administrators: the fallback approvers of an app without an owner. An IT topic sent to
 * them reaches only the IT staff among them (notify() narrows it); prefer itRecipients for those.
 */
export async function adminRecipients(
  tx: Pick<Prisma.TransactionClient, "user">,
): Promise<string[]> {
  const admins = await tx.user.findMany({
    // The administrator rule (lib/administrators.ts): the admin role; automation accounts never count.
    where: {
      ...administratorWhere(),
      status: "ACTIVE",
      mfaRecoveryRequired: false,
    },
    select: { id: true },
  });
  return admins.map((admin) => admin.id);
}
