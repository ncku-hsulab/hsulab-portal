-- Online (expand only): a nullable column and a new table. The previous release keeps compiling
-- inside its own transactions under the same advisory lock and never reads either.
SET LOCAL lock_timeout = '5s';

-- A route attached before Portal knew its machine waits for Connect to name this member owner.
ALTER TABLE "AppRoute" ADD COLUMN "machineClaimedBy" UUID;

-- Changes the gateway configuration must include; the compiler stamps each with its version.
CREATE TABLE "GatewayConfigChange" (
    "id" BIGSERIAL NOT NULL,
    "compiledAt" TIMESTAMP(3),
    "version" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "GatewayConfigChange_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "GatewayConfigChange_compiledAt_idx" ON "GatewayConfigChange"("compiledAt");
