CREATE TABLE "ApplicationIconObject" (
    "id" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApplicationIconObject_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ApplicationIconObject_expiresAt_idx" ON "ApplicationIconObject"("expiresAt");
ALTER TABLE "Application" ADD COLUMN "iconId" UUID;
CREATE UNIQUE INDEX "Application_iconId_key" ON "Application"("iconId");
ALTER TABLE "Application" ADD CONSTRAINT "Application_iconId_fkey"
    FOREIGN KEY ("iconId") REFERENCES "ApplicationIconObject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
