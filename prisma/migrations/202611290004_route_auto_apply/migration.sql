-- Gateway v2 phase 1: route changes apply at once. Each saved change keeps a revision of the
-- route (for history, field merges and revert); there is no separate publish step any more.
-- Run `node apps/api/src/scripts/gateway-pending-check.ts` first: it refuses while saved but
-- unpublished changes exist, because the first change after this release applies all of them.
CREATE TYPE "RouteChangeSource" AS ENUM ('WEB', 'CLI', 'LEASE', 'REVERT', 'SYSTEM', 'MIGRATION');

CREATE TABLE "AppRouteRevision" (
    "routeId" UUID NOT NULL,
    "revision" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "changed" TEXT[],
    "source" "RouteChangeSource" NOT NULL,
    "actorId" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AppRouteRevision_pkey" PRIMARY KEY ("routeId", "revision")
);

CREATE INDEX "AppRouteRevision_createdAt_idx" ON "AppRouteRevision"("createdAt");

ALTER TABLE "AppRouteRevision" ADD CONSTRAINT "AppRouteRevision_routeId_fkey"
  FOREIGN KEY ("routeId") REFERENCES "AppRoute"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Every existing route starts its history at its current revision (RouteSnapshot v1, the same
-- shape `snapshotOf` in route-snapshot.ts writes).
INSERT INTO "AppRouteRevision" ("routeId", "revision", "data", "changed", "source")
SELECT
  r."id",
  r."revision",
  jsonb_build_object(
    'v', 1,
    'name', a."name",
    'hostnameLabel', r."hostnameLabel",
    'ingress', r."ingress"::text,
    'upstream', jsonb_build_object(
      'scheme', r."upstreamScheme",
      'host', r."upstreamHost",
      'port', r."upstreamPort",
      'insecure', r."upstreamInsecure"
    ),
    'enabled', r."enabled",
    'access', r."access"::text,
    'accessRoles', COALESCE((
      SELECT jsonb_agg(role."key" ORDER BY role."key")
      FROM "ApplicationRole" link JOIN "Role" role ON role."id" = link."roleId"
      WHERE link."applicationId" = a."id"
    ), '[]'::jsonb),
    'sourceAllowlist', to_jsonb(r."sourceAllowlist"),
    'listed', a."listed",
    'directoryRoles', COALESCE((
      SELECT jsonb_agg(role."key" ORDER BY role."key")
      FROM "ApplicationDirectoryRole" link JOIN "Role" role ON role."id" = link."roleId"
      WHERE link."applicationId" = a."id"
    ), '[]'::jsonb),
    'category', a."category",
    'rules', COALESCE((
      SELECT jsonb_agg(
        jsonb_build_object(
          'prefix', rule."prefix",
          'methods', (SELECT COALESCE(jsonb_agg(m ORDER BY m), '[]'::jsonb) FROM unnest(rule."methods") AS m),
          'mode', rule."mode"::text
        )
        ORDER BY rule."position"
      )
      FROM "AppRouteRule" rule WHERE rule."routeId" = r."id"
    ), '[]'::jsonb),
    'tokenHeader', r."tokenHeader"
  ),
  ARRAY[]::TEXT[],
  'MIGRATION'
FROM "AppRoute" r JOIN "Application" a ON a."id" = r."applicationId";
