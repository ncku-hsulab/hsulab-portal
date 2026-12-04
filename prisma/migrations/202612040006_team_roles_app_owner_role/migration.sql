-- Team roles (系統設定 › 角色) and apps owned by a role.
ALTER TABLE "Role" ADD COLUMN "team" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Role" ADD COLUMN "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "Application" ADD COLUMN "ownerRoleId" UUID;
ALTER TABLE "Application" ADD CONSTRAINT "Application_ownerRoleId_fkey"
  FOREIGN KEY ("ownerRoleId") REFERENCES "Role"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "Application_ownerRoleId_idx" ON "Application"("ownerRoleId");
-- One person or one role manages an app, never both.
ALTER TABLE "Application" ADD CONSTRAINT "Application_one_owner"
  CHECK (num_nonnulls("ownerId", "ownerRoleId") <= 1);
