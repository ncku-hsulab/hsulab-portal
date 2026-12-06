import { z } from "zod";
import type { Db } from "../../lib/db.ts";
import { every, exclusive, type JobCoordination, type ScheduledJob } from "../../lib/schedule.ts";
import { gatewayReleaseHeld } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";

/** Holds are history after this long (the receiver's own logs keep 30 days too). */
const HOLD_RETENTION_MS = 30 * 24 * 60 * 60_000;

const heldAgents = z
  .array(z.object({ agentId: z.string().max(64) }).loose())
  .max(100)
  .catch([]);

/**
 * The release preflight (deploy/k8s/migration-plan.mjs) records a release it held because an
 * online gateway agent runs an older release than it needs. Administrators hear
 * about each held release once; the receiver retries it on the next poll by itself.
 */
export async function noticeReleaseHolds(db: Db, now = new Date()): Promise<number> {
  await db.gatewayReleaseHold.deleteMany({
    where: { createdAt: { lt: new Date(now.getTime() - HOLD_RETENTION_MS) } },
  });
  const holds = await db.gatewayReleaseHold.findMany({
    where: { notifiedAt: null },
    orderBy: { createdAt: "asc" },
    take: 20,
  });
  if (!holds.length) return 0;
  const recipients = await adminRecipients(db);
  let sent = 0;
  for (const hold of holds) {
    const agents = heldAgents.parse(hold.agents).map((agent) => agent.agentId);
    await db.$transaction(async (tx) => {
      sent += await notify(tx, gatewayReleaseHeld, {
        recipients,
        subject: { type: "release", id: hold.version },
        data: { version: hold.version, agents: agents.slice(0, 5), count: agents.length },
        dedupeKey: `system.gateway_release_held:${hold.version}`,
      });
      await tx.gatewayReleaseHold.update({
        where: { version: hold.version },
        data: { notifiedAt: now },
      });
    });
  }
  return sent;
}

export function startReleaseHoldNotices(db: Db, coordination?: JobCoordination): ScheduledJob {
  return every("Release hold notices", 60_000, () => noticeReleaseHolds(db).then(() => undefined), {
    initialDelayMs: 30_000,
    ...exclusive(coordination),
  });
}
