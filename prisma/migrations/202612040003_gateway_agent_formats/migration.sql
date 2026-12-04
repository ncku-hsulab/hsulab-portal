-- Gateway agents report their release and the access-state formats they read; a release the
-- receiver holds for an outdated agent is recorded for Portal to notify administrators.
ALTER TABLE "GatewayAgentReport" ADD COLUMN "agentVersion" VARCHAR(40);
ALTER TABLE "GatewayAgentReport" ADD COLUMN "accessFormats" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[];

CREATE TABLE "GatewayReleaseHold" (
    "version" VARCHAR(20) NOT NULL,
    "requiredFormat" INTEGER NOT NULL,
    "agents" JSONB NOT NULL DEFAULT '[]',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "notifiedAt" TIMESTAMP(3),

    CONSTRAINT "GatewayReleaseHold_pkey" PRIMARY KEY ("version")
);

CREATE INDEX "GatewayReleaseHold_notifiedAt_idx" ON "GatewayReleaseHold"("notifiedAt");
