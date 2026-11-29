-- Routes `hsulab expose` keeps alive with heartbeats. Nullable columns only: older releases ignore them.
-- CreateEnum
CREATE TYPE "AppRouteLeaseKind" AS ENUM ('TEMPORARY', 'SERVICE');

-- AlterTable
ALTER TABLE "AppRoute" ADD COLUMN     "lastSeenAt" TIMESTAMP(3),
ADD COLUMN     "leaseDevice" VARCHAR(120),
ADD COLUMN     "leaseExpiresAt" TIMESTAMP(3),
ADD COLUMN     "leaseKind" "AppRouteLeaseKind";

-- CreateIndex
CREATE INDEX "AppRoute_leaseExpiresAt_idx" ON "AppRoute"("leaseExpiresAt");
