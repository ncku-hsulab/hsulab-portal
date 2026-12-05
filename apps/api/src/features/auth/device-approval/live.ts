import type { Prisma } from "../../../generated/prisma/client.ts";
import type { Db } from "../../../lib/db.ts";

/**
 * Delivery to pages that have Portal open, behind one small interface. The shared
 * `/api/v1/events` channel (SSE fanned out with Postgres LISTEN/NOTIFY) will implement
 * `LiveBus`; until it lands, `noLiveBus` publishes nothing and open pages poll
 * `GET /api/v1/me/sign-in-requests`, which also renews their presence (`Session.liveAt`).
 */

export type SignInApprovalEvent = { type: "request" | "closed"; id: string };

export interface LiveBus {
  /** Called inside the transaction that changed the request, so it fans out only on commit. */
  publish(
    tx: Prisma.TransactionClient,
    userId: string,
    event: { kind: "signin-approval"; data: SignInApprovalEvent },
  ): Promise<void>;
}

export const noLiveBus: LiveBus = { publish: async () => undefined };

/** A device counts as having Portal open while its heartbeat is this fresh. */
export const LIVE_WINDOW_MS = 45_000;
const TOUCH_EVERY_MS = 30_000;

/** Renews this device's presence, at most once per 30 s. */
export async function touchLive(db: Db, sessionId: string, now = new Date()): Promise<void> {
  await db.session.updateMany({
    where: {
      id: sessionId,
      OR: [{ liveAt: null }, { liveAt: { lt: new Date(now.getTime() - TOUCH_EVERY_MS) } }],
    },
    data: { liveAt: now },
  });
}
