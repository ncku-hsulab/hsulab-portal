-- Gateway v2 phase 0: agents ack the access generation on their state stream and report the
-- routes they quarantined.
ALTER TABLE "GatewayAgentReport" ADD COLUMN "accessGeneration" BIGINT;
ALTER TABLE "GatewayAgentReport" ADD COLUMN "routeErrors" JSONB NOT NULL DEFAULT '[]';
