-- hsulab:online-safe — only relaxes NOT NULL and adds a CHECK that every existing row and every
-- write from the previous release (IP upstream, no machineId) already satisfies.
-- S2R: a route points either at an IP upstream or at a HsuLab Connect machine service.
ALTER TYPE "RouteChangeSource" ADD VALUE 'MACHINE';

ALTER TABLE "AppRoute" ALTER COLUMN "upstreamScheme" DROP NOT NULL,
ALTER COLUMN "upstreamHost" DROP NOT NULL,
ALTER COLUMN "upstreamPort" DROP NOT NULL,
ADD COLUMN "machineDirectCandidate" VARCHAR(60);

-- Exactly one target: the IP upstream (all three columns) or the machine upstream.
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_target_check" CHECK (
  ("upstreamScheme" IS NULL) = ("machineId" IS NOT NULL)
  AND ("upstreamHost" IS NULL) = ("machineId" IS NOT NULL)
  AND ("upstreamPort" IS NULL) = ("machineId" IS NOT NULL)
  AND ("machineDirectCandidate" IS NULL OR "machineId" IS NOT NULL)
);
