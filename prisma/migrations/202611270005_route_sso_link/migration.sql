-- AlterTable
ALTER TABLE "AppRoute" ADD COLUMN     "ssoApplicationId" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "AppRoute_ssoApplicationId_key" ON "AppRoute"("ssoApplicationId");

-- AddForeignKey
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_ssoApplicationId_fkey" FOREIGN KEY ("ssoApplicationId") REFERENCES "Application"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Data: link the routes and sign-in clients that production already has as two entries.
-- Idempotent and guarded by slugs: a missing app, a non-OIDC/SAML client, a client that is
-- itself a route's app or already linked, or a route that already has a link, is left alone.
-- route-sso-link:data begin
UPDATE "AppRoute" AS r
SET "ssoApplicationId" = s."id"
FROM "Application" AS a, "Application" AS s,
  (VALUES ('route-grafana', 'grafana'), ('route-pve', 'proxmox-sso')) AS pair(route_slug, sso_slug)
WHERE r."applicationId" = a."id"
  AND a."slug" = pair.route_slug
  AND s."slug" = pair.sso_slug
  AND r."ssoApplicationId" IS NULL
  AND s."type" IN ('OIDC', 'SAML')
  AND NOT EXISTS (SELECT 1 FROM "AppRoute" AS o WHERE o."applicationId" = s."id")
  AND NOT EXISTS (SELECT 1 FROM "AppRoute" AS o WHERE o."ssoApplicationId" = s."id");
-- route-sso-link:data end
