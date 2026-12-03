-- Gateway access v2, phase 3: external people (email sign-in), their per-app grants, requests,
-- Portal and app sessions. Everything here expires and is deleted by housekeeping.


-- CreateEnum
CREATE TYPE "ExternalNameMode" AS ENUM ('OFF', 'OPTIONAL', 'REQUIRED');

-- CreateEnum
CREATE TYPE "PatternEffect" AS ENUM ('ALLOW', 'DENY');

-- CreateEnum
CREATE TYPE "GrantSource" AS ENUM ('LIST', 'PATTERN', 'REQUEST', 'INVITE');

-- CreateEnum
CREATE TYPE "GrantStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('PENDING', 'DECLINED');

-- AlterTable
ALTER TABLE "GatewayCode" ADD COLUMN     "grantId" UUID,
ADD COLUMN     "guestSessionId" UUID,
ADD COLUMN     "personId" UUID,
ALTER COLUMN "userId" DROP NOT NULL;

-- CreateTable
CREATE TABLE "ExternalAccessPolicy" (
    "routeId" UUID NOT NULL,
    "requestAccess" BOOLEAN NOT NULL DEFAULT false,
    "maxSessionSeconds" INTEGER NOT NULL DEFAULT 604800,
    "defaultSessionSeconds" INTEGER NOT NULL DEFAULT 86400,
    "nameMode" "ExternalNameMode" NOT NULL DEFAULT 'OPTIONAL',
    "welcomeText" VARCHAR(500),
    "contactEmail" VARCHAR(254),
    "defaultGrantDays" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExternalAccessPolicy_pkey" PRIMARY KEY ("routeId")
);

-- CreateTable
CREATE TABLE "ExternalEmailPattern" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "effect" "PatternEffect" NOT NULL,
    "pattern" VARCHAR(254) NOT NULL,
    "note" VARCHAR(120),
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalEmailPattern_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalPerson" (
    "id" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "displayName" VARCHAR(80),
    "lastSeenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalGrant" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "subject" VARCHAR(40) NOT NULL,
    "personId" UUID,
    "source" "GrantSource" NOT NULL,
    "status" "GrantStatus" NOT NULL DEFAULT 'ACTIVE',
    "expiresAt" TIMESTAMP(3),
    "note" VARCHAR(500),
    "createdById" UUID,
    "revokedById" UUID,
    "revokedAt" TIMESTAMP(3),
    "lastSignInAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalGrant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalAccessRequest" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "personId" UUID NOT NULL,
    "message" VARCHAR(500),
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "decidedById" UUID,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalAccessRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalSignInFlow" (
    "id" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "email" VARCHAR(254) NOT NULL,
    "codeHash" TEXT NOT NULL,
    "linkHash" TEXT NOT NULL,
    "browserHash" TEXT NOT NULL,
    "flow" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalSignInFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalPortalSession" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "personId" UUID NOT NULL,
    "persistent" BOOLEAN NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "revokedAt" TIMESTAMP(3),
    "userAgent" VARCHAR(300),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalPortalSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExternalSession" (
    "id" UUID NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "personId" UUID NOT NULL,
    "routeId" UUID NOT NULL,
    "grantId" UUID NOT NULL,
    "portalSessionId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExternalSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ExternalEmailPattern_routeId_effect_pattern_key" ON "ExternalEmailPattern"("routeId", "effect", "pattern");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalPerson_email_key" ON "ExternalPerson"("email");

-- CreateIndex
CREATE INDEX "ExternalGrant_expiresAt_idx" ON "ExternalGrant"("expiresAt");

-- CreateIndex
CREATE INDEX "ExternalGrant_personId_idx" ON "ExternalGrant"("personId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalGrant_routeId_email_key" ON "ExternalGrant"("routeId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalGrant_routeId_subject_key" ON "ExternalGrant"("routeId", "subject");

-- CreateIndex
CREATE INDEX "ExternalAccessRequest_expiresAt_idx" ON "ExternalAccessRequest"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalAccessRequest_routeId_personId_key" ON "ExternalAccessRequest"("routeId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalSignInFlow_linkHash_key" ON "ExternalSignInFlow"("linkHash");

-- CreateIndex
CREATE INDEX "ExternalSignInFlow_email_createdAt_idx" ON "ExternalSignInFlow"("email", "createdAt");

-- CreateIndex
CREATE INDEX "ExternalSignInFlow_routeId_createdAt_idx" ON "ExternalSignInFlow"("routeId", "createdAt");

-- CreateIndex
CREATE INDEX "ExternalSignInFlow_createdAt_idx" ON "ExternalSignInFlow"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalPortalSession_tokenHash_key" ON "ExternalPortalSession"("tokenHash");

-- CreateIndex
CREATE INDEX "ExternalPortalSession_personId_idx" ON "ExternalPortalSession"("personId");

-- CreateIndex
CREATE INDEX "ExternalPortalSession_expiresAt_idx" ON "ExternalPortalSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "ExternalSession_tokenHash_key" ON "ExternalSession"("tokenHash");

-- CreateIndex
CREATE INDEX "ExternalSession_expiresAt_idx" ON "ExternalSession"("expiresAt");

-- CreateIndex
CREATE INDEX "ExternalSession_routeId_idx" ON "ExternalSession"("routeId");

-- CreateIndex
CREATE INDEX "ExternalSession_grantId_idx" ON "ExternalSession"("grantId");

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "ExternalGrant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_guestSessionId_fkey" FOREIGN KEY ("guestSessionId") REFERENCES "ExternalPortalSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalAccessPolicy" ADD CONSTRAINT "ExternalAccessPolicy_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalEmailPattern" ADD CONSTRAINT "ExternalEmailPattern_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "ExternalAccessPolicy"("routeId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalGrant" ADD CONSTRAINT "ExternalGrant_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalGrant" ADD CONSTRAINT "ExternalGrant_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalAccessRequest" ADD CONSTRAINT "ExternalAccessRequest_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalAccessRequest" ADD CONSTRAINT "ExternalAccessRequest_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSignInFlow" ADD CONSTRAINT "ExternalSignInFlow_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalPortalSession" ADD CONSTRAINT "ExternalPortalSession_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSession" ADD CONSTRAINT "ExternalSession_personId_fkey" FOREIGN KEY ("personId") REFERENCES "ExternalPerson"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSession" ADD CONSTRAINT "ExternalSession_routeId_fkey" FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSession" ADD CONSTRAINT "ExternalSession_grantId_fkey" FOREIGN KEY ("grantId") REFERENCES "ExternalGrant"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExternalSession" ADD CONSTRAINT "ExternalSession_portalSessionId_fkey" FOREIGN KEY ("portalSessionId") REFERENCES "ExternalPortalSession"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A code is either a member's or an external person's sign-in.
ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_principal_check"
  CHECK (("userId" IS NOT NULL) <> ("personId" IS NOT NULL));

-- Guests and their app sessions are part of the gateway's access state.
CREATE TRIGGER "gateway_auth_external_session" AFTER INSERT OR UPDATE OR DELETE ON "ExternalSession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_external_person" AFTER UPDATE OF "email", "displayName" OR DELETE ON "ExternalPerson"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_external_grant" AFTER UPDATE OF "status", "expiresAt", "subject", "email" OR DELETE ON "ExternalGrant"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
CREATE TRIGGER "gateway_auth_external_portal_session" AFTER UPDATE OF "revokedAt", "expiresAt" OR DELETE ON "ExternalPortalSession"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
