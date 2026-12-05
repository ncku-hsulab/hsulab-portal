import { createHash, randomBytes, randomInt } from "node:crypto";
import type { Prisma, SignInRequestState } from "../../../generated/prisma/client.ts";
import type { Db } from "../../../lib/db.ts";
import { deviceLabel } from "../../../lib/device.ts";
import type { PushSender } from "../../notifications/web-push.ts";
import { publish } from "../../../lib/realtime/events.ts";
import { PRESENCE_MS } from "../../../lib/realtime/presence.ts";

/**
 * 用其他裝置核准登入 (approved 2026-12-06). A sign-in asks the account's recent devices
 * instead of mailing a code; the person taps the number shown on the new device and confirms
 * with a Passkey there. Every identity gets a request of the same shape, so the requester
 * cannot tell whether an account exists: an unknown one gets a decoy that only expires, and
 * an account without eligible devices gets the email code as before (`reach: "none"`).
 */

export const REQUEST_MS = 120_000;
/** Recent devices: online (Portal open) or signed in within this window, with push on. */
const RECENT_MS = 7 * 86_400_000;
const COOLDOWN_MS = 30_000;
const HOURLY_LIMIT = 10;
const DAILY_LIMIT = 20;
const PUSH_TTL_SECONDS = REQUEST_MS / 1000;

export type Reach = "push" | "in_app" | "none";
export type ClientMeta = { userAgent: string | null; ipAddress: string | null };

export const nonceDigest = (nonce: string) => createHash("sha256").update(nonce).digest("hex");

/** The number to tap and two other two-digit numbers, shuffled. */
export function pickNumbers(): { number: number; choices: number[] } {
  const number = randomInt(10, 100);
  const choices = new Set([number]);
  while (choices.size < 3) choices.add(randomInt(10, 100));
  const shuffled = [...choices];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const other = randomInt(0, index + 1);
    [shuffled[index], shuffled[other]] = [shuffled[other]!, shuffled[index]!];
  }
  return { number, choices: shuffled };
}

type Eligible = {
  push: {
    sessionId: string;
    subscriptions: { id: string; endpoint: string; p256dh: string; auth: string }[];
  }[];
  inApp: string[];
};

/**
 * The devices that may be asked: live, full (not recovery) sessions that accept requests;
 * those with a push subscription and seen within 7 days get a push, and those with Portal open
 * right now (an open realtime stream, lib/realtime/presence.ts) get it in the app.
 */
export async function eligibleDevices(
  tx: Prisma.TransactionClient,
  userId: string,
  now: Date,
): Promise<Eligible> {
  const sessions = await tx.session.findMany({
    where: {
      userId,
      revokedAt: null,
      expiresAt: { gt: now },
      recoveryOnly: false,
      acceptsSignInRequests: true,
    },
    select: {
      id: true,
      createdAt: true,
      streamSeenAt: true,
      pushSubscriptions: { select: { id: true, endpoint: true, p256dh: true, auth: true } },
    },
  });
  const recent = new Date(now.getTime() - RECENT_MS);
  const live = new Date(now.getTime() - PRESENCE_MS);
  return {
    push: sessions
      .filter(
        (session) =>
          session.pushSubscriptions.length > 0 &&
          (session.createdAt > recent ||
            (session.streamSeenAt !== null && session.streamSeenAt > recent)),
      )
      .map((session) => ({ sessionId: session.id, subscriptions: session.pushSubscriptions })),
    inApp: sessions
      .filter((session) => session.streamSeenAt !== null && session.streamSeenAt > live)
      .map((s) => s.id),
  };
}

/** Whether the account may be asked now; past these limits sign-in quietly falls back to email. */
async function withinLimits(tx: Prisma.TransactionClient, userId: string, now: Date) {
  const asked = { userId, reach: { not: "none" } };
  const [last, hour, day] = await Promise.all([
    tx.signInRequest.findFirst({
      where: asked,
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    tx.signInRequest.count({
      where: { ...asked, createdAt: { gt: new Date(now.getTime() - 3_600_000) } },
    }),
    tx.signInRequest.count({
      where: { ...asked, createdAt: { gt: new Date(now.getTime() - 86_400_000) } },
    }),
  ]);
  if (last && now.getTime() - last.createdAt.getTime() < COOLDOWN_MS) return false;
  return hour < HOURLY_LIMIT && day < DAILY_LIMIT;
}

export type Started = {
  id: string;
  nonce: string;
  number: number;
  expiresAt: Date;
  /** After commit: the pushes to send, the closes for replaced requests, and the email code. */
  after: { pushes: PushJob[]; mailTo: string | null };
};
type PushJob = {
  subscription: { endpoint: string; p256dh: string; auth: string };
  payload: Parameters<PushSender>[1];
};

/**
 * Creates the request for any identity. `userId` is null for an unknown identity; `mailTo` is
 * the account to mail a code to when nobody can be asked.
 */
export async function startRequest(
  tx: Prisma.TransactionClient,
  input: {
    user: { id: string; status: string; deviceApprovalSignIn: boolean } | null;
    meta: ClientMeta;
  },
): Promise<Started> {
  const now = new Date();
  const { number, choices } = pickNumbers();
  const nonce = randomBytes(32).toString("base64url");
  const id = crypto.randomUUID();
  const expiresAt = new Date(now.getTime() + REQUEST_MS);
  const user = input.user;
  let reach: Reach = "none";
  let pushes: PushJob[] = [];
  let pushedTo: string[] = [];
  if (user) {
    // Serialize with other requests of this account, so two starts cannot both pass the limits.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id}::uuid FOR UPDATE`;
    if (
      user.deviceApprovalSignIn &&
      user.status === "ACTIVE" &&
      (await withinLimits(tx, user.id, now))
    ) {
      const devices = await eligibleDevices(tx, user.id, now);
      const subscriptions = devices.push.flatMap((device) => device.subscriptions);
      if (subscriptions.length || devices.inApp.length) {
        reach = subscriptions.length ? "push" : "in_app";
        pushedTo = subscriptions.map((subscription) => subscription.id);
        const device = deviceLabel(input.meta.userAgent);
        pushes = subscriptions.map((subscription) => ({
          subscription,
          payload: {
            kind: "sign_in_request",
            requestId: id,
            title: "要讓新裝置登入嗎？",
            body: `${device} 正在登入你的帳號`,
            url: `/apps?sign-in-request=${id}`,
            tag: `sign-in:${id}`,
          },
        }));
      }
    }
  }
  // One open request per account: a newer one replaces the older (its prompts close).
  const replaced = user ? await closeOpen(tx, user.id, "CANCELLED", now) : [];
  await tx.signInRequest.create({
    data: {
      id,
      userId: user?.id ?? null,
      nonceHash: nonceDigest(nonce),
      number,
      choices,
      userAgent: input.meta.userAgent?.slice(0, 400) ?? null,
      ipAddress: input.meta.ipAddress?.slice(0, 64) ?? null,
      reach,
      pushedTo,
      expiresAt,
    },
  });
  if (user && reach !== "none") {
    await publish(tx, {
      kind: "signin-approval",
      audience: { userIds: [user.id] },
      data: { type: "request", id },
    });
    await tx.auditEvent.create({
      data: {
        actorId: null,
        action: "auth.device_approval.request",
        targetType: "user",
        targetId: user.id,
        outcome: "success",
        detail: { requestId: id, reach, devices: pushedTo.length, ip: input.meta.ipAddress },
      },
    });
  }
  return {
    id,
    nonce,
    number,
    expiresAt,
    after: {
      pushes: [...replaced, ...pushes],
      mailTo: user && reach === "none" ? user.id : null,
    },
  };
}

/** The closing push that replaces a request's notification (same tag) on the devices asked. */
async function closingPushes(
  tx: Prisma.TransactionClient,
  request: { id: string; pushedTo: string[] },
): Promise<PushJob[]> {
  if (!request.pushedTo.length) return [];
  const subscriptions = await tx.pushSubscription.findMany({
    where: { id: { in: request.pushedTo } },
    select: { endpoint: true, p256dh: true, auth: true },
  });
  return subscriptions.map((subscription) => ({
    subscription,
    payload: {
      kind: "sign_in_closed",
      requestId: request.id,
      title: "已在其他裝置處理",
      body: "",
      url: "/apps",
      tag: `sign-in:${request.id}`,
    },
  }));
}

/** Ends every open request of an account (a newer request replaces them). */
async function closeOpen(
  tx: Prisma.TransactionClient,
  userId: string,
  state: SignInRequestState,
  now: Date,
): Promise<PushJob[]> {
  const open = await tx.signInRequest.findMany({
    where: { userId, state: "PENDING" },
    select: { id: true, pushedTo: true, reach: true, expiresAt: true },
  });
  const pushes: PushJob[] = [];
  for (const request of open) {
    const ended = request.expiresAt <= now ? "EXPIRED" : state;
    await tx.signInRequest.update({
      where: { id: request.id },
      data: { state: ended, decidedAt: now },
    });
    if (request.reach === "none") continue;
    await publish(tx, {
      kind: "signin-approval",
      audience: { userIds: [userId] },
      data: { type: "closed", id: request.id },
    });
    pushes.push(...(await closingPushes(tx, request)));
  }
  return pushes;
}

/**
 * Moves one open request to its end state, once. Returns the closing pushes to send after
 * commit, or null when the request was no longer open (someone else ended it first).
 */
export async function closeRequest(
  tx: Prisma.TransactionClient,
  id: string,
  state: Exclude<SignInRequestState, "PENDING">,
  extra: { approverSessionId?: string } = {},
): Promise<PushJob[] | null> {
  const now = new Date();
  const ended = await tx.signInRequest.updateMany({
    where: { id, state: "PENDING", ...(state === "EXPIRED" ? {} : { expiresAt: { gt: now } }) },
    data: { state, decidedAt: now, ...extra },
  });
  if (ended.count !== 1) return null;
  const request = await tx.signInRequest.findUniqueOrThrow({
    where: { id },
    select: { id: true, userId: true, reach: true, pushedTo: true },
  });
  if (!request.userId || request.reach === "none") return [];
  await publish(tx, {
    kind: "signin-approval",
    audience: { userIds: [request.userId] },
    data: { type: "closed", id },
  });
  const action = {
    APPROVED: "approve",
    DENIED: "deny",
    MISMATCH: "mismatch",
    EXPIRED: "expire",
    CANCELLED: "cancel",
  }[state];
  await tx.auditEvent.create({
    data: {
      actorId: state === "EXPIRED" || state === "CANCELLED" ? null : request.userId,
      action: `auth.device_approval.${action}`,
      targetType: "sign_in_request",
      targetId: id,
      outcome: state === "APPROVED" ? "success" : "failure",
      ...(extra.approverSessionId
        ? { detail: { approverSessionId: extra.approverSessionId } }
        : {}),
    },
  });
  return closingPushes(tx, request);
}

/** An open request past its time becomes EXPIRED the first time anyone reads it. */
export async function expireIfDue(db: Db, id: string): Promise<PushJob[]> {
  const request = await db.signInRequest.findUnique({
    where: { id },
    select: { state: true, expiresAt: true },
  });
  if (!request || request.state !== "PENDING" || request.expiresAt > new Date()) return [];
  return (await db.$transaction((tx) => closeRequest(tx, id, "EXPIRED"))) ?? [];
}

/**
 * Sends pushes without holding up the response: a request's timing must not depend on whether
 * the account has devices. Dead subscriptions are removed like the delivery job does.
 */
export function dispatch(db: Db, sendPush: PushSender, pushes: PushJob[]): Promise<void> {
  return Promise.all(
    pushes.map(async (job) => {
      const result = await sendPush(job.subscription, job.payload, {
        ttlSeconds: PUSH_TTL_SECONDS,
      }).catch(() => "failed" as const);
      if (result === "gone")
        await db.pushSubscription.deleteMany({ where: { endpoint: job.subscription.endpoint } });
    }),
  ).then(() => undefined);
}
