ALTER TABLE "Application"
ADD COLUMN "maintenanceReason" VARCHAR(500),
ADD COLUMN "maintenanceAlternativeUrl" VARCHAR(2048),
ADD CONSTRAINT "Application_maintenance_check" CHECK (
    ("maintenanceReason" IS NULL AND "maintenanceAlternativeUrl" IS NULL)
    OR ("maintenanceReason" IS NOT NULL AND length(btrim("maintenanceReason")) > 0)
);
