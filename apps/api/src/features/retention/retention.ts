import type { Db } from "../../lib/db.ts";

/** Logs and history (audit events, ended sessions, finished background runs) are kept 30 days. */
export const HISTORY_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Short-lived artifacts (challenges, codes, OIDC tokens) are removed a day after they expire. */
const EXPIRED_GRACE_MS = DAY_MS;
/** Published gateway configurations kept for diagnosis; the newest is always among them. */
const KEPT_GATEWAY_VERSIONS = 20;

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
    "mfaChallenges",
    db.mfaChallenge.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  await record("oauthStates", db.oAuthState.deleteMany({ where: { expiresAt: { lt: expired } } }));
  await record(
    "gatewayCodes",
    db.gatewayCode.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  await record(
    "gatewaySessions",
    db.gatewaySession.deleteMany({ where: { expiresAt: { lt: expired } } }),
  );
  const keepFrom = await db.gatewayConfigVersion.findFirst({
    orderBy: { version: "desc" },
    skip: KEPT_GATEWAY_VERSIONS - 1,
    select: { version: true },
  });
  await record(
    "gatewayConfigVersions",
    keepFrom
      ? db.gatewayConfigVersion.deleteMany({ where: { version: { lt: keepFrom.version } } })
      : Promise.resolve({ count: 0 }),
  );
  return counts;
}

/** Runs the pruning shortly after start, then hourly. */
export function startRetention(db: Db) {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const counts = await pruneHistory(db);
      const removed = Object.entries(counts).filter(([, count]) => count > 0);
      if (removed.length)
        process.stdout.write(
          `Portal retention removed ${removed.map(([name, count]) => `${count} ${name}`).join(", ")}.\n`,
        );
    } catch {
      process.stderr.write("Portal retention run failed; retrying next hour.\n");
    } finally {
      running = false;
    }
  };
  setInterval(() => void run(), 60 * 60 * 1000).unref();
  setTimeout(() => void run(), 30_000).unref();
}
