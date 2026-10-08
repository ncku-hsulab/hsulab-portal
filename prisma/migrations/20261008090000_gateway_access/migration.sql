-- CreateEnum
CREATE TYPE "AppRouteRuleMode" AS ENUM ('PUBLIC', 'SSO', 'SSO_OR_TOKEN', 'TOKEN');

-- CreateEnum
CREATE TYPE "AccessTokenKind" AS ENUM ('PERSONAL', 'SERVICE');

-- AlterTable
ALTER TABLE "AppRoute" ADD COLUMN     "tokenHeader" VARCHAR(64);

-- CreateTable
CREATE TABLE "AppRouteRule" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "prefix" VARCHAR(200) NOT NULL,
    "methods" TEXT[],
    "mode" "AppRouteRuleMode" NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "AppRouteRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewaySession" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "userId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewaySession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessToken" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "prefix" VARCHAR(16) NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "kind" "AccessTokenKind" NOT NULL,
    "ownerId" UUID,
    "createdById" UUID,
    "rateLimit" INTEGER,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "useCount" BIGINT NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccessToken_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AccessTokenRoute" (
    "tokenId" UUID NOT NULL,
    "routeId" UUID NOT NULL,

    CONSTRAINT "AccessTokenRoute_pkey" PRIMARY KEY ("tokenId","routeId")
);

-- CreateTable
CREATE TABLE "GatewayAuthState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "generation" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "GatewayAuthState_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "AppRouteRule_routeId_position_key" ON "AppRouteRule"("routeId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "GatewaySession_tokenHash_key" ON "GatewaySession"("tokenHash");

-- CreateIndex
CREATE INDEX "GatewaySession_expiresAt_idx" ON "GatewaySession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "AccessToken_tokenHash_key" ON "AccessToken"("tokenHash");

-- CreateIndex
CREATE INDEX "AccessToken_ownerId_idx" ON "AccessToken"("ownerId");

-- AddForeignKey
ALTER TABLE "AppRouteRule" ADD CONSTRAINT "AppRouteRule_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewaySession" ADD CONSTRAINT "GatewaySession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewaySession" ADD CONSTRAINT "GatewaySession_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewaySession" ADD CONSTRAINT "GatewaySession_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessToken" ADD CONSTRAINT "AccessToken_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessToken" ADD CONSTRAINT "AccessToken_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessTokenRoute" ADD CONSTRAINT "AccessTokenRoute_tokenId_fkey" FOREIGN KEY ("tokenId") REFERENCES "AccessToken"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccessTokenRoute" ADD CONSTRAINT "AccessTokenRoute_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The gateway's access state: one counter, bumped whenever anything it depends on changes, so
-- the gateway agent can wait for a change instead of the gateway asking per request.
INSERT INTO "GatewayAuthState" ("id", "generation") VALUES (1, 0);

CREATE FUNCTION "gateway_auth_bump"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "GatewayAuthState" SET "generation" = "generation" + 1 WHERE "id" = 1;
  RETURN NULL;
END;
$$;

CREATE TRIGGER "gateway_auth_user" AFTER UPDATE OF "status", "username", "email" OR DELETE ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_user_role" AFTER INSERT OR UPDATE OR DELETE ON "UserRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_session" AFTER UPDATE OF "revokedAt", "expiresAt" OR DELETE ON "Session"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_application" AFTER UPDATE OF "anyAccount" ON "Application"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_application_role" AFTER INSERT OR UPDATE OR DELETE ON "ApplicationRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_route" AFTER INSERT OR DELETE OR UPDATE OF "access" ON "AppRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_gateway_session" AFTER INSERT OR UPDATE OR DELETE ON "GatewaySession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
-- Usage counters ("lastUsedAt", "useCount") are written every minute and are not access state.
CREATE TRIGGER "gateway_auth_token" AFTER INSERT OR DELETE OR UPDATE OF "revokedAt", "expiresAt", "rateLimit", "ownerId" ON "AccessToken"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_token_route" AFTER INSERT OR UPDATE OR DELETE ON "AccessTokenRoute"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
