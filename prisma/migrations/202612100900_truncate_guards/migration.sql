-- Security review H5 (2026-12-09): TRUNCATE is refused on every append-only or monotonic table, as UPDATE
-- and DELETE already are. A TRUNCATE skips the row triggers, so each table needs its own BEFORE TRUNCATE
-- statement trigger. The four tables below had one from their own migrations; this migration puts each
-- one back in place (drop, then create), so the guard holds on every database however it was built.

DROP TRIGGER IF EXISTS "admin_roster_version_no_truncate" ON "AdminRosterVersion";
CREATE TRIGGER "admin_roster_version_no_truncate"
  BEFORE TRUNCATE ON "AdminRosterVersion"
  FOR EACH STATEMENT EXECUTE FUNCTION "admin_roster_version_append_only"();

DROP TRIGGER IF EXISTS "admin_roster_watermark_no_truncate" ON "AdminRosterWatermark";
CREATE TRIGGER "admin_roster_watermark_no_truncate"
  BEFORE TRUNCATE ON "AdminRosterWatermark"
  FOR EACH STATEMENT EXECUTE FUNCTION "admin_roster_watermark_guard"();

DROP TRIGGER IF EXISTS "connect_key_revocation_no_truncate" ON "ConnectKeyRevocation";
CREATE TRIGGER "connect_key_revocation_no_truncate"
  BEFORE TRUNCATE ON "ConnectKeyRevocation"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_key_revocation_guard"();

DROP TRIGGER IF EXISTS "connect_chain_root_no_truncate" ON "ConnectChainRoot";
CREATE TRIGGER "connect_chain_root_no_truncate"
  BEFORE TRUNCATE ON "ConnectChainRoot"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_chain_root_guard"();
