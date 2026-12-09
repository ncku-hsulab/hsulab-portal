-- Round 3 (third review round).
--
-- (H-6) The roster watermark can only describe a version that is stored: it never moves past the
-- stored head, and its hash must be the hash stored for that version. The row-level writes are
-- still append-only (202612100500); this closes the case where a watermark is raised ahead of the
-- chain it protects. A store inserts the versions before it moves the watermark, in one transaction,
-- so the normal path passes these checks.
--
-- (Revocations) A revocation row must carry its signed hsulab.key-revocation/1 envelope. Unsigned
-- positions are refused by the bridge and no longer served in the snapshot; the `reason` column is
-- dropped with its only writer.

CREATE OR REPLACE FUNCTION "admin_roster_watermark_guard"() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
  stored_max INTEGER;
  stored_hash VARCHAR(64);
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'AdminRosterWatermark is kept (% refused)', TG_OP;
  END IF;
  IF NEW."version" < OLD."version"
     OR (NEW."version" = OLD."version" AND NEW."hash" <> OLD."hash") THEN
    RAISE EXCEPTION 'AdminRosterWatermark only moves up (% -> %)', OLD."version", NEW."version";
  END IF;
  IF NEW."version" > 0 THEN
    SELECT MAX("version") INTO stored_max FROM "AdminRosterVersion";
    IF stored_max IS NULL OR NEW."version" > stored_max THEN
      RAISE EXCEPTION 'AdminRosterWatermark is ahead of the stored roster (% > %)',
        NEW."version", COALESCE(stored_max, 0);
    END IF;
    SELECT "hash" INTO stored_hash FROM "AdminRosterVersion" WHERE "version" = NEW."version";
    IF stored_hash IS DISTINCT FROM NEW."hash" THEN
      RAISE EXCEPTION 'AdminRosterWatermark hash does not match the stored version %', NEW."version";
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "ConnectKeyRevocation" WHERE "envelope" IS NULL) THEN
    RAISE EXCEPTION 'ConnectKeyRevocation has unsigned rows; they must be signed before this migration';
  END IF;
END $$;

ALTER TABLE "ConnectKeyRevocation" ALTER COLUMN "envelope" SET NOT NULL;
ALTER TABLE "ConnectKeyRevocation" DROP COLUMN "reason";

-- The snapshot content changes (unsigned entries are no longer served): bump the generation.
UPDATE "ConnectDirectoryState" SET "generation" = "generation" + 1 WHERE "id" = 1;
