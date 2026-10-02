CREATE TABLE "ApplicationDirectoryRole" (
    "applicationId" UUID NOT NULL,
    "roleId" UUID NOT NULL,
    CONSTRAINT "ApplicationDirectoryRole_pkey" PRIMARY KEY ("applicationId", "roleId"),
    CONSTRAINT "ApplicationDirectoryRole_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationDirectoryRole_roleId_fkey" FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Preserve every existing entry's visibility; the original SSO access rules stay untouched.
INSERT INTO "ApplicationDirectoryRole" ("applicationId", "roleId")
SELECT "applicationId", "roleId" FROM "ApplicationRole";
