-- Strong session gates (2026-12-09).
-- 1. A signed-in person can verify again with a linked GitHub/Discord account that has two-factor on.
ALTER TYPE "OAuthPurpose" ADD VALUE 'REAUTH';

-- 2. INFRA routes accept only gateway sessions whose Portal sign-in is strong, so the sessions part of
-- the gateway access state also moves when a sign-in's factor changes or a route changes zone.
CREATE TRIGGER "gateway_auth_session_factor" AFTER UPDATE OF "factor" ON "Session"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions');
CREATE TRIGGER "gateway_auth_route_zone" AFTER DELETE OR UPDATE OF "zone" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"('sessions', 'routes');
