-- Reachability probes the gateway agents run for lab-services managers (kept 10 minutes).
-- CreateTable
CREATE TABLE "GatewayProbe" (
    "id" UUID NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "userId" UUID NOT NULL,
    "scheme" VARCHAR(5) NOT NULL,
    "host" VARCHAR(45) NOT NULL,
    "port" INTEGER NOT NULL,
    "insecure" BOOLEAN NOT NULL,
    "path" VARCHAR(256) NOT NULL,
    "websocket" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayProbe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GatewayProbeResult" (
    "probeId" UUID NOT NULL,
    "agentId" VARCHAR(64) NOT NULL,
    "tcp" VARCHAR(12) NOT NULL,
    "httpStatus" INTEGER,
    "tls" VARCHAR(8),
    "websocket" VARCHAR(12),
    "latencyMs" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GatewayProbeResult_pkey" PRIMARY KEY ("probeId","agentId")
);

-- CreateIndex
CREATE UNIQUE INDEX "GatewayProbe_seq_key" ON "GatewayProbe"("seq");

-- CreateIndex
CREATE INDEX "GatewayProbe_createdAt_idx" ON "GatewayProbe"("createdAt");

-- CreateIndex
CREATE INDEX "GatewayProbe_userId_createdAt_idx" ON "GatewayProbe"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "GatewayProbe" ADD CONSTRAINT "GatewayProbe_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GatewayProbeResult" ADD CONSTRAINT "GatewayProbeResult_probeId_fkey" FOREIGN KEY ("probeId") REFERENCES "GatewayProbe"("id") ON DELETE CASCADE ON UPDATE CASCADE;

