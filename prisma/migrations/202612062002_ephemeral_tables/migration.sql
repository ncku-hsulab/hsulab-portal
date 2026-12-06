-- Short-lived rows stop writing WAL, and the hot lookups get the indexes they need.
--
-- UNLOGGED: no WAL (so a transaction that writes only these needs no fsync at commit), and the
-- table is emptied by crash recovery (not by a clean restart). Only tables whose loss after a
-- crash is harmless: a fixed-window counter starts again, a pending Passkey ceremony or a probe
-- has to be retried, an open page resynchronises. Each table's owned sequence follows it to
-- UNLOGGED, and an unlogged sequence restarts after a crash: ids that clients and replicas
-- compare (RealtimeEvent.id, GatewayProbe.seq) must keep growing, so those stay LOGGED.
-- SET UNLOGGED rewrites each table under a short exclusive lock; all of them are small.
-- RateLimitBucket too (accepted 2026-12-06): a crash restarts the open windows, a rare and
-- visible event; sign-in lockouts (SignInBlock) stay logged.
--
-- Prisma runs this file as one transaction. A lock the old release keeps busy for 5 s fails
-- the migration and rolls it all back, so the receiver keeps the old release, instead of
-- queueing every request behind the waiting ALTER.
SET LOCAL lock_timeout = '5s';

-- Rate-limit windows (lib/rate-limit.ts).
ALTER TABLE "RateLimitBucket" SET UNLOGGED;

-- The realtime replay buffer (docs/REALTIME.md): an empty table answers a resume with resync.
ALTER TABLE "RealtimeEvent" SET UNLOGGED;
ALTER SEQUENCE "RealtimeEvent_id_seq" SET LOGGED;

-- WebAuthn challenges: a lost row only fails its ceremony (nothing can be replayed against a
-- challenge that no longer exists).
ALTER TABLE "PasskeyChallenge" SET UNLOGGED;

-- Gateway reachability probes; the results reference the probes, so they go first.
ALTER TABLE "GatewayProbeResult" SET UNLOGGED;
ALTER TABLE "GatewayProbe" SET UNLOGGED;
ALTER SEQUENCE "GatewayProbe_seq_seq" SET LOGGED;

-- The delivery claim reads pending rows by due time only; sent rows (nearly all) stay out.
DROP INDEX "NotificationDelivery_state_nextAt_idx";
CREATE INDEX "NotificationDelivery_pending_nextAt_idx" ON "NotificationDelivery"("nextAt", "id")
  WHERE "state" = 'PENDING';

-- Challenge budgets count by purpose (and person) over the last minute; the person's rows are
-- also what deleting an account cascades to.
CREATE INDEX "PasskeyChallenge_purpose_createdAt_idx" ON "PasskeyChallenge"("purpose", "createdAt");
CREATE INDEX "PasskeyChallenge_userId_purpose_createdAt_idx" ON "PasskeyChallenge"("userId", "purpose", "createdAt");

-- Inventory: the worker claims the oldest queued (or lease-expired) run; the page lists the
-- newest runs.
CREATE INDEX "InventoryRun_claim_idx" ON "InventoryRun"("createdAt") WHERE "status" IN ('queued', 'running');
CREATE INDEX "InventoryRun_createdAt_id_idx" ON "InventoryRun"("createdAt", "id");
