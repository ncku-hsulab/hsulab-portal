-- A route may be served at an exact custom host (APP_ROUTE_CUSTOM_HOSTS, admin only) instead of
-- `<label>.<suffix>`. Adds a nullable column and its unique index: one route per host.
-- AlterTable
ALTER TABLE "AppRoute" ADD COLUMN     "customHost" VARCHAR(253);

-- CreateIndex
CREATE UNIQUE INDEX "AppRoute_customHost_key" ON "AppRoute"("customHost");
