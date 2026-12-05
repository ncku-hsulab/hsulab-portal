-- Each part of the gateway access state gets a mark that its triggers rotate with the generation,
-- so a build reuses the parts whose rows did not change. Random marks, not counters: after a
-- database restore a counter could repeat a value for different rows.
ALTER TABLE "GatewayAuthState"
  ADD COLUMN "sessionsMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "guestsMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "tokensMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "usersMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "routesMark" UUID NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN "keyMark" UUID NOT NULL DEFAULT gen_random_uuid();

-- The trigger's arguments name the parts its table feeds; without arguments every part moves.
CREATE OR REPLACE FUNCTION "gateway_auth_bump"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  every boolean := TG_NARGS = 0;
BEGIN
  UPDATE "GatewayAuthState" SET
    "generation" = "generation" + 1,
    "sessionsMark" = CASE WHEN every OR 'sessions' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "sessionsMark" END,
    "guestsMark" = CASE WHEN every OR 'guests' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "guestsMark" END,
    "tokensMark" = CASE WHEN every OR 'tokens' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "tokensMark" END,
    "usersMark" = CASE WHEN every OR 'users' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "usersMark" END,
    "routesMark" = CASE WHEN every OR 'routes' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "routesMark" END,
    "keyMark" = CASE WHEN every OR 'key' = ANY(TG_ARGV) THEN gen_random_uuid() ELSE "keyMark" END
  WHERE "id" = 1;
  RETURN NULL;
END;
$$;

-- The same events as before; only the arguments are new. A user's status and recovery flag
-- also filter sessions, and a role's key is read by both routes and users.
DROP TRIGGER "gateway_auth_user" ON "User";
CREATE TRIGGER "gateway_auth_user" AFTER DELETE OR UPDATE OF "status", "username", "email" ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions', 'users');
DROP TRIGGER "gateway_auth_user_profile" ON "User";
CREATE TRIGGER "gateway_auth_user_profile" AFTER UPDATE OF "displayName" ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('users');
DROP TRIGGER "gateway_auth_user_recovery" ON "User";
CREATE TRIGGER "gateway_auth_user_recovery" AFTER UPDATE OF "mfaRecoveryRequired" ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions', 'users');
DROP TRIGGER "gateway_auth_user_role" ON "UserRole";
CREATE TRIGGER "gateway_auth_user_role" AFTER INSERT OR UPDATE OR DELETE ON "UserRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('users');
DROP TRIGGER "gateway_auth_session" ON "Session";
CREATE TRIGGER "gateway_auth_session" AFTER DELETE OR UPDATE OF "revokedAt", "expiresAt" ON "Session"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions');
DROP TRIGGER "gateway_auth_session_recovery" ON "Session";
CREATE TRIGGER "gateway_auth_session_recovery" AFTER UPDATE OF "recoveryOnly" ON "Session"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions');
DROP TRIGGER "gateway_auth_application" ON "Application";
CREATE TRIGGER "gateway_auth_application" AFTER UPDATE OF "anyAccount" ON "Application"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes');
DROP TRIGGER "gateway_auth_application_role" ON "ApplicationRole";
CREATE TRIGGER "gateway_auth_application_role" AFTER INSERT OR UPDATE OR DELETE ON "ApplicationRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes');
DROP TRIGGER "gateway_auth_route" ON "AppRoute";
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "accessMode", "membersEnabled", "memberRolesOnly", "externalsEnabled", "applicationId" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes');
DROP TRIGGER "gateway_auth_role" ON "Role";
CREATE TRIGGER "gateway_auth_role" AFTER UPDATE OF "key" OR DELETE ON "Role"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes', 'users');
DROP TRIGGER "gateway_auth_gateway_session" ON "GatewaySession";
CREATE TRIGGER "gateway_auth_gateway_session" AFTER INSERT OR UPDATE OR DELETE ON "GatewaySession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions');
DROP TRIGGER "gateway_auth_external_session" ON "ExternalSession";
CREATE TRIGGER "gateway_auth_external_session" AFTER INSERT OR UPDATE OR DELETE ON "ExternalSession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('guests');
DROP TRIGGER "gateway_auth_external_grant" ON "ExternalGrant";
CREATE TRIGGER "gateway_auth_external_grant" AFTER DELETE OR UPDATE OF "status", "expiresAt", "subject", "email", "routeId", "personId" ON "ExternalGrant"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('guests');
DROP TRIGGER "gateway_auth_external_person" ON "ExternalPerson";
CREATE TRIGGER "gateway_auth_external_person" AFTER DELETE OR UPDATE OF "email", "displayName" ON "ExternalPerson"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('guests');
DROP TRIGGER "gateway_auth_external_portal_session" ON "ExternalPortalSession";
CREATE TRIGGER "gateway_auth_external_portal_session" AFTER DELETE OR UPDATE OF "revokedAt", "expiresAt" ON "ExternalPortalSession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('guests');
DROP TRIGGER "gateway_auth_token" ON "AccessToken";
CREATE TRIGGER "gateway_auth_token" AFTER INSERT OR DELETE OR UPDATE OF "revokedAt", "expiresAt", "rateLimit", "ownerId", "tokenHash", "scopes", "previousHash", "previousValidUntil" ON "AccessToken"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('tokens');
DROP TRIGGER "gateway_auth_token_route" ON "AccessTokenRoute";
CREATE TRIGGER "gateway_auth_token_route" AFTER INSERT OR UPDATE OR DELETE ON "AccessTokenRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('tokens');
DROP TRIGGER "gateway_auth_identity_key" ON "GatewayIdentityKey";
CREATE TRIGGER "gateway_auth_identity_key" AFTER INSERT OR UPDATE OR DELETE ON "GatewayIdentityKey"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('key');
