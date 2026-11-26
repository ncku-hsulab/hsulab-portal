-- Apps keep a manager besides administrators; existing apps stay administrator-managed.
ALTER TABLE "Application" ADD COLUMN "ownerId" UUID;

CREATE INDEX "Application_ownerId_idx" ON "Application"("ownerId");

ALTER TABLE "Application" ADD CONSTRAINT "Application_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
