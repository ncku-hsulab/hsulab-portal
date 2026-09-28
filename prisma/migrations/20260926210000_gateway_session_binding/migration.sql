ALTER TABLE "GatewayCode" ADD COLUMN "sessionId" UUID;

CREATE INDEX "GatewayCode_sessionId_idx" ON "GatewayCode"("sessionId");

ALTER TABLE "GatewayCode" ADD CONSTRAINT "GatewayCode_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;
