CREATE TABLE "ApplicationSso" (
  "applicationId" UUID NOT NULL PRIMARY KEY,
  "settings" JSONB NOT NULL,
  "secretCiphertext" TEXT,
  "signingCertPem" TEXT,
  "entityId" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "revokedAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ApplicationSso_applicationId_fkey" FOREIGN KEY ("applicationId")
    REFERENCES "Application"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
