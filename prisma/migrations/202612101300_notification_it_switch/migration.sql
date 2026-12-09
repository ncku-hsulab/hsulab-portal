-- Notifications round (2026-12-09 owner decisions).
-- 1. IT／基礎設施人員: off for everyone; on only for henry753951.
ALTER TABLE "User" ADD COLUMN "itNotifications" BOOLEAN NOT NULL DEFAULT false;
UPDATE "User" SET "itNotifications" = true WHERE "username" = 'henry753951';

-- 6. Inbox delete becomes 封存 (reversible). `inbox` tells a row that was never in the inbox (its
-- inbox switch was off) from one the person archived; every archived row so far is the former.
ALTER TABLE "Notification" ADD COLUMN "inbox" BOOLEAN NOT NULL DEFAULT true;
UPDATE "Notification" SET "inbox" = false WHERE "archivedAt" IS NOT NULL;

-- 3. 需要處理 reads firing alerts from their state, not from notifications (warnings no longer
-- notify). The stored state lacks the group and text, and part of it is stale (TargetDown since
-- 11-27): start over; Alertmanager resends every firing group within its repeat interval.
DELETE FROM "SystemAlert";
ALTER TABLE "SystemAlert" ADD COLUMN "groupId" VARCHAR(32) NOT NULL;
ALTER TABLE "SystemAlert" ADD COLUMN "severity" VARCHAR(16) NOT NULL;
ALTER TABLE "SystemAlert" ADD COLUMN "title" VARCHAR(200) NOT NULL;
ALTER TABLE "SystemAlert" ADD COLUMN "summary" VARCHAR(600) NOT NULL DEFAULT '';

