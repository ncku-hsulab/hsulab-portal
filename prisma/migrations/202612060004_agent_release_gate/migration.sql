-- Agents no longer say which access-state formats they read; the release gate compares the
-- agent release each one reports (or is inferred to run) with the one a Portal image needs
-- (apps/api/gateway-agent-minimum.json). Drops columns: a stopped-writer release.
ALTER TABLE "GatewayAgentReport" DROP COLUMN "accessFormats";
ALTER TABLE "GatewayReleaseHold" ADD COLUMN "requiredAgentVersion" VARCHAR(40) NOT NULL DEFAULT 'v0.1.84';
ALTER TABLE "GatewayReleaseHold" ALTER COLUMN "requiredAgentVersion" DROP DEFAULT;
ALTER TABLE "GatewayReleaseHold" DROP COLUMN "requiredFormat";
