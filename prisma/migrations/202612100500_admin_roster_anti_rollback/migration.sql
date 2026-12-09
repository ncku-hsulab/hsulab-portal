-- Anti-rollback for the signed administrator roster (security review H1, 2026-12-09).
--
-- (a) AdminRosterVersion is append-only at the database level: a stored version can be neither
--     changed, removed nor truncated by the application. Triggers raise on UPDATE, DELETE and TRUNCATE.
-- (b) AdminRosterWatermark keeps the highest accepted version and its hash. It only moves up, in the
--     transaction that stores accepted versions. A stored chain shorter than it, or one whose hash at
--     that version differs, is a rollback (the roster state fails).
-- (c) The revocation singleton of protocol v0.8.0 is gone: protocol v0.9.0 carries revokedSigners
--     inside each roster version, so Portal needs no side table. Its gateway trigger goes with the table.

-- (a) Append-only versions.
CREATE FUNCTION "admin_roster_version_append_only"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'AdminRosterVersion is append-only (% refused)', TG_OP;
END;
$$;

CREATE TRIGGER "admin_roster_version_no_change"
  BEFORE UPDATE OR DELETE ON "AdminRosterVersion"
  FOR EACH ROW EXECUTE FUNCTION "admin_roster_version_append_only"();

CREATE TRIGGER "admin_roster_version_no_truncate"
  BEFORE TRUNCATE ON "AdminRosterVersion"
  FOR EACH STATEMENT EXECUTE FUNCTION "admin_roster_version_append_only"();

-- (b) The high watermark.
CREATE TABLE "AdminRosterWatermark" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "version" INTEGER NOT NULL DEFAULT 0,
    "hash" VARCHAR(64) NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminRosterWatermark_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AdminRosterWatermark_singleton" CHECK ("id" = 1)
);

INSERT INTO "AdminRosterWatermark" ("id") VALUES (1);

-- Start from what is already stored, so an existing chain is not treated as fresh.
UPDATE "AdminRosterWatermark" AS w
   SET "version" = latest."version", "hash" = latest."hash", "updatedAt" = CURRENT_TIMESTAMP
  FROM (SELECT "version", "hash" FROM "AdminRosterVersion" ORDER BY "version" DESC LIMIT 1) AS latest
 WHERE w."id" = 1;

CREATE FUNCTION "admin_roster_watermark_guard"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'AdminRosterWatermark is kept (% refused)', TG_OP;
  END IF;
  IF NEW."version" < OLD."version"
     OR (NEW."version" = OLD."version" AND NEW."hash" <> OLD."hash") THEN
    RAISE EXCEPTION 'AdminRosterWatermark only moves up (% -> %)', OLD."version", NEW."version";
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "admin_roster_watermark_only_up"
  BEFORE UPDATE OR DELETE ON "AdminRosterWatermark"
  FOR EACH ROW EXECUTE FUNCTION "admin_roster_watermark_guard"();

CREATE TRIGGER "admin_roster_watermark_no_truncate"
  BEFORE TRUNCATE ON "AdminRosterWatermark"
  FOR EACH STATEMENT EXECUTE FUNCTION "admin_roster_watermark_guard"();

-- (c) The v0.8.0 revocation positions are carried by the versions now.
DROP TABLE "AdminRosterRevocation";
