-- The signed roster is verified in Portal (2026-12-09 approved). The revocation positions Connect
-- pushes with each chain are stored beside it (one row), so the verifier replays the same inputs
-- that Connect used. A stored chain that does not verify gives no administrators.
-- CreateTable
CREATE TABLE "AdminRosterRevocation" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "chainRevoked" JSONB NOT NULL DEFAULT '[]',
    "rosterRevokedAt" JSONB NOT NULL DEFAULT '{}',
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminRosterRevocation_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AdminRosterRevocation_singleton" CHECK ("id" = 1)
);

INSERT INTO "AdminRosterRevocation" ("id") VALUES (1);

-- Administrators are decided by a user's kind too (automation is never one): a change of kind
-- moves the gateway access state like a status change does.
DROP TRIGGER "gateway_auth_user" ON "User";
CREATE TRIGGER "gateway_auth_user" AFTER DELETE OR UPDATE OF "status", "username", "email", "kind" ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions', 'users');

-- A new roster version, or new revocation positions, move who is an administrator: the gateway
-- access state changes in the same transaction that stores them, so a removed administrator loses
-- admin in gateway-protected apps at once.
CREATE TRIGGER "gateway_auth_admin_roster" AFTER INSERT ON "AdminRosterVersion"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('users');
CREATE TRIGGER "gateway_auth_admin_revocation" AFTER UPDATE ON "AdminRosterRevocation"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('users');
