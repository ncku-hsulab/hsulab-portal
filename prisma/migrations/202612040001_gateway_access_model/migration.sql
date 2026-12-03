-- Gateway access v2, phase 2: a route's own requirement (免登入 / 需要登入) and which audiences
-- may sign in replace the single PUBLIC / SSO / SSO_ROLES value; rules get an audience; access
-- tokens get scopes and a rotation overlap; apps remember who they have seen.

CREATE TYPE "AppRouteAccessMode" AS ENUM ('PUBLIC', 'SIGN_IN');
CREATE TYPE "RuleAudience" AS ENUM ('ANY', 'MEMBERS', 'EXTERNALS');
CREATE TYPE "AccessTokenScope" AS ENUM ('GATEWAY', 'DIRECTORY');
CREATE TYPE "SubjectKind" AS ENUM ('MEMBER', 'EXTERNAL');

-- The old trigger watches "access"; it is recreated below for the new columns.
DROP TRIGGER "gateway_auth_route" ON "AppRoute";

ALTER TABLE "AppRoute"
  ADD COLUMN "accessMode" "AppRouteAccessMode" NOT NULL DEFAULT 'SIGN_IN',
  ADD COLUMN "membersEnabled" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "memberRolesOnly" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "externalsEnabled" BOOLEAN NOT NULL DEFAULT false;

-- PUBLIC → 免登入 (members may sign in, any account); SSO → any account; SSO_ROLES → roles.
UPDATE "AppRoute" SET
  "accessMode" = CASE WHEN "access" = 'PUBLIC' THEN 'PUBLIC'::"AppRouteAccessMode" ELSE 'SIGN_IN'::"AppRouteAccessMode" END,
  "memberRolesOnly" = ("access" = 'SSO_ROLES');

ALTER TABLE "AppRoute" DROP COLUMN "access";
DROP TYPE "AppRouteAccess";

ALTER TABLE "AppRouteRule" ADD COLUMN "audience" "RuleAudience" NOT NULL DEFAULT 'ANY';

ALTER TABLE "AccessToken"
  ADD COLUMN "scopes" "AccessTokenScope"[] DEFAULT ARRAY['GATEWAY']::"AccessTokenScope"[],
  ADD COLUMN "directoryRateLimit" INTEGER,
  ADD COLUMN "previousHash" TEXT,
  ADD COLUMN "previousValidUntil" TIMESTAMP(3),
  ADD COLUMN "rotatedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX "AccessToken_previousHash_key" ON "AccessToken"("previousHash");

CREATE TABLE "AppSubjectLink" (
    "routeId" UUID NOT NULL,
    "subject" VARCHAR(64) NOT NULL,
    "kind" "SubjectKind" NOT NULL,
    "userId" UUID,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),
    "lostAccessAt" TIMESTAMP(3),
    CONSTRAINT "AppSubjectLink_pkey" PRIMARY KEY ("routeId","subject")
);
CREATE INDEX "AppSubjectLink_lostAccessAt_idx" ON "AppSubjectLink"("lostAccessAt");
CREATE INDEX "AppSubjectLink_userId_idx" ON "AppSubjectLink"("userId");
ALTER TABLE "AppSubjectLink" ADD CONSTRAINT "AppSubjectLink_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "AppSubjectLink" ADD CONSTRAINT "AppSubjectLink_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- The access state carries each route's member roles and audiences, and gateway-scoped tokens
-- (with a rotated token's previous hash during its overlap).
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "accessMode", "membersEnabled", "memberRolesOnly", "externalsEnabled" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
DROP TRIGGER "gateway_auth_token" ON "AccessToken";
CREATE TRIGGER "gateway_auth_token" AFTER INSERT OR DELETE OR UPDATE OF "revokedAt", "expiresAt", "rateLimit", "ownerId", "tokenHash", "scopes", "previousHash", "previousValidUntil" ON "AccessToken"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
