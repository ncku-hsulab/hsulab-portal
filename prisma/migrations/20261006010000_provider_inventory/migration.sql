CREATE TYPE "InventoryProvider" AS ENUM ('github', 'cloudflare');
CREATE TYPE "InventoryRunStatus" AS ENUM ('queued', 'running', 'succeeded', 'failed');
CREATE TABLE "InventorySource" (
  "provider" "InventoryProvider" PRIMARY KEY,
  "target" TEXT NOT NULL,
  "snapshot" JSONB,
  "observedAt" TIMESTAMP(3),
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE TABLE "InventoryRun" (
  "id" UUID PRIMARY KEY,
  "provider" "InventoryProvider" NOT NULL REFERENCES "InventorySource"("provider"),
  "target" TEXT NOT NULL,
  "status" "InventoryRunStatus" NOT NULL DEFAULT 'queued',
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "availableAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leaseId" UUID,
  "leaseUntil" TIMESTAMP(3),
  "errorCode" TEXT,
  "summary" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL
);
CREATE INDEX "InventoryRun_status_availableAt_leaseUntil_idx" ON "InventoryRun"("status", "availableAt", "leaseUntil");
CREATE INDEX "InventoryRun_provider_createdAt_idx" ON "InventoryRun"("provider", "createdAt");
CREATE UNIQUE INDEX "InventoryRun_one_active_source" ON "InventoryRun"("provider") WHERE "status" IN ('queued', 'running');
