-- Route upstreams and probes may name an in-cluster Service (<svc>.<ns>.svc.cluster.local).
ALTER TABLE "AppRoute" ALTER COLUMN "upstreamHost" SET DATA TYPE VARCHAR(253);
ALTER TABLE "GatewayProbe" ALTER COLUMN "host" SET DATA TYPE VARCHAR(253);
