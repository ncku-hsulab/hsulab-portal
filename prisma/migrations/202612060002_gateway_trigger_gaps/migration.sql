-- The access state also reads the route's app (for its roles), role keys and which route and
-- person a guest grant belongs to. None changes through the API today, but a write from anywhere
-- else must still reach the gateway (test/gateway-triggers.integration.ts checks the coverage).
DROP TRIGGER "gateway_auth_route" ON "AppRoute";
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "accessMode", "membersEnabled", "memberRolesOnly", "externalsEnabled", "applicationId" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_role" AFTER UPDATE OF "key" OR DELETE ON "Role"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
DROP TRIGGER "gateway_auth_external_grant" ON "ExternalGrant";
CREATE TRIGGER "gateway_auth_external_grant" AFTER UPDATE OF "status", "expiresAt", "subject", "email", "routeId", "personId" OR DELETE ON "ExternalGrant"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
