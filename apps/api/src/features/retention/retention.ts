import type { Db } from "../../lib/db.ts";
import { every, type ScheduledJob } from "../../lib/schedule.ts";
import { backgroundJobFailing } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";

/** Logs and history (audit events, ended sessions, finished background runs) are kept 30 days. */
export const HISTORY_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Short-lived artifacts (challenges, codes, OIDC tokens) are removed a day after they expire. */
const EXPIRED_GRACE_MS = DAY_MS;
/**
 * Signed gateway configurations: every route change signs one, so the newest 200 or those of
 * the last 7 days are kept, whichever is more (the newest is always among them).
 */
const KEPT_GATEWAY_VERSIONS = 200;
const KEPT_GATEWAY_VERSION_DAYS = 7;
/** Route history (變更紀錄): 180 days; the current revision of a route always stays. */
export const ROUTE_REVISION_DAYS = 180;

/**
 * Deletes data that only records the past, so the database grows with content (users, apps,
 * mail, routes) and not with time. Every bound is checked inside its DELETE, so concurrent
 * runs (several replicas) are harmless.
 */
export async function pruneHistory(db: Db, now = new Date()): Promise<Record<string, number>> {
  const history = new Date(now.getTime() - HISTORY_RETENTION_DAYS * DAY_MS);
  const expired = new Date(now.getTime() - EXPIRED_GRACE_MS);
  const counts: Record<string, number> = {};
  const record = async (name: string, run: Promise<{ count: number }>) => {
    counts[name] = (await run).count;
  };
  await record("auditEvents", db.auditEvent.deleteMany({ where: { createdAt: { lt: history } } }));
  await record(
    "inventoryRuns",
    db.inventoryRun.deleteMany({
      where: { status: { in: ["succeeded", "failed"] }, updatedAt: { lt: history } },
    }),
  );
  // Ended sessions: expired, or revoked, for longer than the history window.
  await record(
    "sessions",
    db.session.deleteMany({
      where: { OR: [{ expiresAt: { lt: history } }, { revokedAt: { lt: history } }] },
    }),
  );
  await record(
    "oidcArtifacts",
    db.oidcArtifact.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  await record(
    "passkeyChallenges",
    db.passkeyChallenge.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  await record(
    "emailChallenges",
    db.emailChallenge.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  await record(
    "emailChanges",
    db.emailChange.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  await record(
    "mfaChallenges",
    db.mfaChallenge.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  await record("oauthStates", db.oAuthState.deleteMany({ where: { expiresAt: { lt: expired } } }));
  await record(
    "rateLimitBuckets",
    db.rateLimitBucket.deleteMany({ where: { windowEnd: { lt: expired } } }),
  );
  await record(
    "gatewayCodes",
    db.gatewayCode.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  await record(
    "gatewaySessions",
    db.gatewaySession.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  // The inbox keeps 30 days; deliveries and action tokens go with their notification.
  await record(
    "notifications",
    db.notification.deleteMany({ where: { createdAt: { lt: history } } }),
  );
  // Resolved alerts only: a firing one must stay known so repeats keep quiet.
  await record(
    "systemAlerts",
    db.systemAlert.deleteMany({ where: { status: "RESOLVED", updatedAt: { lt: history } } }),
  );
  await record(
    "notificationActionTokens",
    db.notificationActionToken.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  const keepFrom = await db.gatewayConfigVersion.findFirst({
    orderBy: { version: "desc" },
    skip: KEPT_GATEWAY_VERSIONS - 1,
    select: { version: true },
  });
  await record(
    "gatewayConfigVersions",
    keepFrom
      ? db.gatewayConfigVersion.deleteMany({
          where: {
            version: { lt: keepFrom.version },
            createdAt: { lt: new Date(now.getTime() - KEPT_GATEWAY_VERSION_DAYS * DAY_MS) },
          },
        })
      : Promise.resolve({ count: 0 }),
  );
  const revisionsBefore = new Date(now.getTime() - ROUTE_REVISION_DAYS * DAY_MS);
  counts.routeRevisions = await db.$executeRaw`
    DELETE FROM "AppRouteRevision" AS old USING "AppRoute" AS route
    WHERE old."routeId" = route."id" AND old."createdAt" < ${revisionsBefore}
      AND old."revision" < route."revision"`;
  return counts;
}

/** Consecutive failed passes after which administrators are told (once a day). */
const ALERT_AFTER_FAILURES = 3;

/** Runs the pruning shortly after start, then hourly. */
export function startRetention(db: Db): ScheduledJob {
  let failures = 0;
  return every(
    "Portal retention",
    60 * 60 * 1000,
    async () => {
      let counts: Record<string, number>;
      try {
        counts = await pruneHistory(db);
        failures = 0;
      } catch (error) {
        failures++;
        if (failures >= ALERT_AFTER_FAILURES)
          await notify(db, backgroundJobFailing, {
            recipients: await adminRecipients(db),
            subject: { type: "job", id: "retention" },
            data: { job: "retention" },
            dedupeKey: `system.background_job_failing:retention:${new Date().toISOString().slice(0, 10)}`,
          }).catch(() => undefined);
        throw error;
      }
      const removed = Object.entries(counts).filter(([, count]) => count > 0);
      if (removed.length)
        process.stdout.write(
          `Portal retention removed ${removed.map(([name, count]) => `${count} ${name}`).join(", ")}.\n`,
        );
    },
    { initialDelayMs: 30_000 },
  );
}
