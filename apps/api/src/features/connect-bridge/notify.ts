import {
  AUTOMATION_SIGNED_TOPIC,
  automationSignedData,
  recordAutomationSignature,
} from "../automation/signatures.ts";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { connectTopics } from "../notifications/catalog.ts";
import { storeForwards, type ForwardInput } from "../notifications/forward.ts";
import { notify } from "../notifications/notify.ts";
import {
  bridgeCaller,
  bridgeErrorSchema,
  bridgeRateLimitedSchema,
  bridgeSecurity,
  rateLimited,
  type BridgeDeps,
} from "./context.ts";
import { bridgeLimits, take } from "./rate.ts";

/**
 * P3: Connect's notifications through Portal's one `notify()`. Each event names one Portal
 * user; Portal checks the topic, the data and that the recipient is still an active account.
 * Event IDs are idempotent for 24 h (and the notification's dedupe key keeps them so for as
 * long as the notification exists).
 */

export const NOTIFY_PATH = "/api/v1/connect-bridge/notify";
export const MAX_EVENTS = 200;
const EVENT_ID = /^[A-Za-z0-9:._-]{1,200}$/;
/** A Connect-issued action token: compact JWS or opaque base64url. */
const ACTION_TOKEN = /^[A-Za-z0-9._~-]{16,2048}$/;
const DEDUPE_MS = 24 * 3600_000;

const actionSchema = z
  .object({
    id: z.string().max(40),
    method: z.string().max(10),
    url: z.string().max(300),
    token: z.string().max(2048),
  })
  .strict();
const eventSchema = z
  .object({
    id: z.string(),
    topic: z.string().max(80),
    recipient: z.string(),
    data: z.record(z.string(), z.unknown()),
    actions: z.array(actionSchema).max(4).optional(),
  })
  .strict()
  .openapi("ConnectNotifyEvent");
export const notifyBodySchema = z
  .object({ events: z.array(eventSchema).min(1).max(MAX_EVENTS) })
  .strict()
  .openapi("ConnectNotifyBatch");
const notifyResultSchema = z
  .object({
    accepted: z.array(z.string()),
    duplicates: z.array(z.string()),
    dropped: z.array(
      z.object({
        id: z.string(),
        reason: z.enum([
          "invalid_event",
          "unknown_topic",
          "unknown_recipient",
          "inactive_recipient",
          "muted",
        ]),
      }),
    ),
    /** Events kept without an action button whose target or token was not allowed. */
    ignoredActions: z.array(z.string()),
  })
  .openapi("ConnectNotifyResult");
export type NotifyResult = z.infer<typeof notifyResultSchema>;
type NotifyEvent = z.infer<typeof eventSchema>;
type Dropped = NotifyResult["dropped"][number]["reason"];

/** The one action Portal forwards: 拒絕 on an access request, to exactly its Connect URL. */
export function allowedForwards(
  connectOrigin: string,
  event: NotifyEvent,
  data: Record<string, unknown>,
  now: Date,
): { forwards: ForwardInput[]; ignored: boolean } {
  if (!event.actions?.length) return { forwards: [], ignored: false };
  const requestId = typeof data.requestId === "string" ? data.requestId : "";
  const expiresAt = typeof data.expiresAt === "string" ? new Date(data.expiresAt) : null;
  const expected = `${connectOrigin}/api/v1/requests/${requestId}/deny`;
  const forwards: ForwardInput[] = [];
  let ignored = false;
  for (const action of event.actions) {
    const ok =
      event.topic === "connect.access_request" &&
      action.id === "deny" &&
      action.method === "POST" &&
      action.url === expected &&
      ACTION_TOKEN.test(action.token) &&
      expiresAt !== null &&
      expiresAt > now &&
      !forwards.length;
    if (!ok) {
      ignored = true;
      continue;
    }
    // Usable until the request expires, never longer than the push's own day.
    const until = Math.min(expiresAt.getTime(), now.getTime() + 24 * 3600_000);
    forwards.push({
      action: "deny",
      url: expected,
      token: action.token,
      expiresAt: new Date(until),
    });
  }
  return { forwards, ignored };
}

type Tx = Prisma.TransactionClient;

/** Writes one batch (inside the caller's transaction); the limits were already taken. */
export async function intakeEvents(
  tx: Tx,
  options: { connectOrigin: string; secret: string },
  events: readonly NotifyEvent[],
  now = new Date(),
): Promise<NotifyResult> {
  const result: NotifyResult = { accepted: [], duplicates: [], dropped: [], ignoredActions: [] };
  const drop = (id: string, reason: Dropped) => result.dropped.push({ id, reason });
  const seen = new Set(
    (
      await tx.connectNotifyEvent.findMany({
        where: {
          id: { in: events.map((event) => event.id) },
          receivedAt: { gt: new Date(now.getTime() - DEDUPE_MS) },
        },
        select: { id: true },
      })
    ).map((row) => row.id),
  );
  const recipients = new Map(
    (
      await tx.user.findMany({
        where: {
          id: {
            in: events.flatMap((event) =>
              z.uuid().safeParse(event.recipient).success ? [event.recipient] : [],
            ),
          },
        },
        select: {
          id: true,
          status: true,
          mfaRecoveryRequired: true,
          kind: true,
          username: true,
          displayName: true,
        },
      })
    ).map((user) => [user.id, user]),
  );
  for (const event of events) {
    if (!EVENT_ID.test(event.id)) {
      drop(event.id.slice(0, 200), "invalid_event");
      continue;
    }
    if (seen.has(event.id)) {
      result.duplicates.push(event.id);
      continue;
    }
    seen.add(event.id);
    // Remembered whatever happens next, so a retried batch never changes the outcome.
    await tx.connectNotifyEvent.upsert({
      where: { id: event.id },
      create: { id: event.id, receivedAt: now },
      update: { receivedAt: now },
    });
    // An automation account's signature: audited every time, administrators told once an hour.
    if (event.topic === AUTOMATION_SIGNED_TOPIC) {
      const parsed = automationSignedData.safeParse(event.data);
      const signer = recipients.get(event.recipient);
      if (!parsed.success) drop(event.id, "invalid_event");
      else if (signer?.kind !== "AUTOMATION") drop(event.id, "unknown_recipient");
      else {
        await recordAutomationSignature(tx, signer, parsed.data, event.id, now);
        result.accepted.push(event.id);
      }
      continue;
    }
    const entry = connectTopics.get(event.topic);
    if (!entry) {
      drop(event.id, "unknown_topic");
      continue;
    }
    const parsed = entry.topic.data.safeParse(event.data);
    if (!parsed.success) {
      drop(event.id, "invalid_event");
      continue;
    }
    const recipient = recipients.get(event.recipient);
    if (!recipient) {
      drop(event.id, "unknown_recipient");
      continue;
    }
    // The chain flag follows Connect whatever happens to the notice (an inactive account, every
    // channel off, retention later): events apply in the order they arrive (P3 carries no event
    // time), so a later reset clears it and a later creation sets it again. A creation keeps the
    // earliest time while the flag stays set.
    if (entry.chain === "created")
      await tx.user.updateMany({
        where: { id: recipient.id, connectChainCreatedAt: null },
        data: { connectChainCreatedAt: now },
      });
    else if (entry.chain === "reset")
      await tx.user.updateMany({
        where: { id: recipient.id },
        data: { connectChainCreatedAt: null },
      });
    if (recipient.status !== "ACTIVE" || recipient.mfaRecoveryRequired) {
      drop(event.id, "inactive_recipient");
      continue;
    }
    const data = event.data;
    const { forwards, ignored } = allowedForwards(options.connectOrigin, event, data, now);
    if (ignored) result.ignoredActions.push(event.id);
    const dedupeKey = `connect:${event.id}`;
    // The actor (requester or decider) only names who did it; a missing account shows no name.
    const actorId = entry.actor?.(parsed.data as Record<string, unknown>);
    const created = await notify(tx, entry.topic, {
      recipients: [recipient.id],
      subject: entry.subject(data),
      ...(actorId && { actorId }),
      data: parsed.data,
      dedupeKey,
    });
    if (!created) {
      // Every channel switched off, or an older copy of the same event still exists.
      const existing = await tx.notification.count({
        where: { dedupeKey: `${dedupeKey}:${recipient.id}` },
      });
      if (existing) result.duplicates.push(event.id);
      else drop(event.id, "muted");
      continue;
    }
    if (forwards.length) {
      const row = await tx.notification.findUniqueOrThrow({
        where: { dedupeKey: `${dedupeKey}:${recipient.id}` },
        select: { id: true },
      });
      await storeForwards(tx, options.secret, row.id, forwards);
    }
    result.accepted.push(event.id);
  }
  return result;
}

export function registerNotifyRoute(app: OpenAPIHono, deps: BridgeDeps): void {
  app.openAPIRegistry.registerPath(
    createRoute({
      method: "post",
      path: NOTIFY_PATH,
      tags: ["connect-bridge"],
      security: bridgeSecurity,
      description: `P3. Notifications from HsuLab Connect (scope \`notify:write\`): at most one request per 10 s, ${MAX_EVENTS} events per request and 2,000 events per hour (429 with Retry-After; nothing is written). Each event names one Portal user, who must be an active account. Event IDs are idempotent for 24 h. Only \`connect.access_request\` may carry an action: \`deny\`, POST, exactly \`<Connect>/api/v1/requests/{requestId}/deny\`, which the push forwards to Connect.`,
      request: { body: { content: { "application/json": { schema: notifyBodySchema } } } },
      responses: {
        200: {
          description: "Per-event outcome",
          content: { "application/json": { schema: notifyResultSchema } },
        },
        400: {
          description: "Malformed batch",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        401: {
          description: "Not a bridge credential",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        403: {
          description: "Missing scope",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
        429: {
          description: "Limit reached",
          content: { "application/json": { schema: bridgeRateLimitedSchema } },
        },
        503: {
          description: "Bridge not configured",
          content: { "application/json": { schema: bridgeErrorSchema } },
        },
      },
    }),
  );
  app.post(NOTIFY_PATH, async (c) => {
    const auth = await bridgeCaller(deps, c, "notify:write");
    if ("response" in auth) return auth.response;
    const raw: unknown = await c.req.json().catch(() => null);
    const events = (raw as { events?: unknown } | null)?.events;
    if (Array.isArray(events) && events.length > MAX_EVENTS)
      return c.json({ error: "too_many_events" }, 400);
    const parsed = notifyBodySchema.safeParse(raw);
    if (!parsed.success) return c.json({ error: "invalid_request" }, 400);
    const batch = parsed.data.events;
    const outcome = await processBatch(deps.db, deps, batch);
    if ("retryAfterSeconds" in outcome) return rateLimited(c, outcome.retryAfterSeconds);
    return c.json(outcome, 200);
  });
}

class Limited extends Error {
  readonly retryAfterSeconds: number;
  constructor(seconds: number) {
    super("rate_limited");
    this.retryAfterSeconds = seconds;
  }
}

/** Limits, then intake, in one transaction: a refused batch writes and counts nothing. */
export async function processBatch(
  db: Db,
  deps: Pick<BridgeDeps, "config">,
  batch: readonly NotifyEvent[],
  now = new Date(),
): Promise<NotifyResult | { retryAfterSeconds: number }> {
  try {
    return await db.$transaction(
      async (tx) => {
        const request = await take(tx, bridgeLimits.notifyRequests, 1, now);
        if (!request.ok) throw new Limited(request.retryAfterSeconds);
        const hourly = await take(tx, bridgeLimits.notifyEvents, batch.length, now);
        if (!hourly.ok) throw new Limited(hourly.retryAfterSeconds);
        return intakeEvents(
          tx,
          { connectOrigin: deps.config.CONNECT_AUDIENCE, secret: deps.config.CONNECT_SEALING_KEY! },
          batch,
          now,
        );
      },
      { timeout: 30_000 },
    );
  } catch (error) {
    if (error instanceof Limited) return { retryAfterSeconds: error.retryAfterSeconds };
    throw error;
  }
}
