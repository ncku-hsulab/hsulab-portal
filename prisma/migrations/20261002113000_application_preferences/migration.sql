CREATE TABLE "ApplicationPreference" (
    "userId" UUID NOT NULL,
    "applicationId" UUID NOT NULL,
    "favorite" BOOLEAN NOT NULL DEFAULT false,
    "lastOpenedAt" TIMESTAMP(3),
    CONSTRAINT "ApplicationPreference_pkey" PRIMARY KEY ("userId", "applicationId"),
    CONSTRAINT "ApplicationPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApplicationPreference_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "Application"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
