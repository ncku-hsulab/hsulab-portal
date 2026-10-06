-- App routes served by the apps gateway, their approved upstream networks and signed versions.
ALTER TABLE "Application" ADD COLUMN "anyAccount" BOOLEAN NOT NULL DEFAULT false;

CREATE TYPE "AppRouteAccess" AS ENUM ('PUBLIC', 'SSO', 'SSO_ROLES');

CREATE TABLE "UpstreamNetwork" (
  "id" UUID NOT NULL,
  "cidr" TEXT NOT NULL,
  "label" VARCHAR(80) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "UpstreamNetwork_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "UpstreamNetwork_cidr_key" ON "UpstreamNetwork"("cidr");

CREATE TABLE "AppRoute" (
  "id" UUID NOT NULL,
  "hostnameLabel" VARCHAR(63) NOT NULL,
  "upstreamScheme" VARCHAR(5) NOT NULL,
  "upstreamHost" VARCHAR(45) NOT NULL,
  "upstreamPort" INTEGER NOT NULL,
  "upstreamInsecure" BOOLEAN NOT NULL DEFAULT false,
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "access" "AppRouteAccess" NOT NULL DEFAULT 'SSO_ROLES',
  "sourceAllowlist" TEXT[],
  "applicationId" UUID NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "AppRoute_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "AppRoute_scheme" CHECK ("upstreamScheme" IN ('http', 'https')),
  CONSTRAINT "AppRoute_port" CHECK ("upstreamPort" BETWEEN 1 AND 65535)
);
CREATE UNIQUE INDEX "AppRoute_hostnameLabel_key" ON "AppRoute"("hostnameLabel");
CREATE UNIQUE INDEX "AppRoute_applicationId_key" ON "AppRoute"("applicationId");
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_applicationId_fkey"
  FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "GatewayConfigVersion" (
  "version" SERIAL NOT NULL,
  "body" TEXT NOT NULL,
  "signature" TEXT NOT NULL,
  "publishedBy" UUID,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "GatewayConfigVersion_pkey" PRIMARY KEY ("version")
);

CREATE TABLE "GatewayAgentReport" (
  "agentId" VARCHAR(64) NOT NULL,
  "appliedVersion" INTEGER,
  "lastSeenAt" TIMESTAMP(3) NOT NULL,
  "lastError" VARCHAR(500),
  "certificateNotAfter" TIMESTAMP(3),
  CONSTRAINT "GatewayAgentReport_pkey" PRIMARY KEY ("agentId")
);
