-- The signed administrator roster is removed (2026-12-09 approved). Administrators are the `admin` role
-- again: the one source of truth, sent to HsuLab Connect in the directory snapshot. The roster was never
-- active (its genesis was empty, so the role decided), so no role row changes here.
-- The roster tables go with their guard triggers (dropped with the table); the two guard functions go too.
DROP TABLE IF EXISTS "AdminRosterVersion";
DROP TABLE IF EXISTS "AdminRosterWatermark";
DROP FUNCTION IF EXISTS "admin_roster_version_append_only"();
DROP FUNCTION IF EXISTS "admin_roster_watermark_guard"();
-- The directory snapshot no longer carries `adminRoster`: bump the generation so Connect takes the new content.
UPDATE "ConnectDirectoryState" SET "generation" = "generation" + 1 WHERE "id" = 1;
