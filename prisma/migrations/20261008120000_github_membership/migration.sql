CREATE TABLE "GithubGrant" (
 "organization" TEXT NOT NULL, "providerUserId" TEXT NOT NULL, "scope" TEXT NOT NULL,
 "username" TEXT NOT NULL, "state" TEXT NOT NULL, "invitationId" INTEGER,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" TIMESTAMP(3) NOT NULL,
 CONSTRAINT "GithubGrant_pkey" PRIMARY KEY ("organization", "providerUserId", "scope"),
 CONSTRAINT "GithubGrant_state_check" CHECK ("state" IN ('applying','owned','revoking','review','revoked'))
);
