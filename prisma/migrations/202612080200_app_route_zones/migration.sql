-- Route zones (2026-12-08): LAB `<label>.apps|int.hsulab.net`, INFRA `<label>.infra.hsulab.net`,
-- MEMBER `<label>.<namespace>.apps|int.hsulab.net`. Existing routes stay LAB; labels are unique
-- per zone and namespace instead of globally.
-- CreateEnum
CREATE TYPE "AppRouteZone" AS ENUM ('LAB', 'INFRA', 'MEMBER');

-- AlterTable
ALTER TABLE "AppRoute" ADD COLUMN     "namespace" VARCHAR(63) NOT NULL DEFAULT '',
ADD COLUMN     "zone" "AppRouteZone" NOT NULL DEFAULT 'LAB';

-- DropIndex
DROP INDEX "AppRoute_hostnameLabel_key";

-- CreateIndex
CREATE UNIQUE INDEX "AppRoute_zone_namespace_hostnameLabel_key" ON "AppRoute"("zone", "namespace", "hostnameLabel");
