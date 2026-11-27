-- hsulab:online-safe
-- Pending email changes (expand only: a new enum and table; no existing column changes).
-- Self-service changes are confirmed with a code sent to the new address; administrator
-- requests are confirmed through a one-time link sent there.

-- CreateEnum
CREATE TYPE "EmailChangeKind" AS ENUM ('SELF', 'ADMIN');

-- CreateTable
CREATE TABLE "EmailChange" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "kind" "EmailChangeKind" NOT NULL,
    "newEmail" TEXT NOT NULL,
    "oldEmail" TEXT NOT NULL,
    "sessionId" UUID,
    "requestedById" UUID,
    "codeHash" TEXT,
    "tokenHash" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "consumedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EmailChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "EmailChange_tokenHash_key" ON "EmailChange"("tokenHash");

-- CreateIndex
CREATE INDEX "EmailChange_userId_createdAt_idx" ON "EmailChange"("userId", "createdAt");

-- AddForeignKey
ALTER TABLE "EmailChange" ADD CONSTRAINT "EmailChange_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
