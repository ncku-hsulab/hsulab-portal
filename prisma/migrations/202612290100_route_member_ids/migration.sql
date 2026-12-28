ALTER TABLE "AppRoute" ADD COLUMN "memberIds" UUID[] NOT NULL DEFAULT '{}',
  ADD CONSTRAINT "route_member_ids_restricted" CHECK (cardinality("memberIds") = 0 OR "memberRolesOnly");
DROP TRIGGER "gateway_auth_route" ON "AppRoute";
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "accessMode", "membersEnabled", "memberRolesOnly", "memberIds", "externalsEnabled", "applicationId" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('routes');
