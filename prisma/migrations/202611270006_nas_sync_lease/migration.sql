-- NAS sync compares desired state instead of User.updatedAt, backs off failures and leases
-- the DSM work so it runs outside database transactions.
ALTER TABLE "NasAccount"
  ADD COLUMN "appliedEmail" TEXT,
  ADD COLUMN "attemptedKey" TEXT,
  ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextAttemptAt" TIMESTAMP(3),
  ADD COLUMN "verifiedAt" TIMESTAMP(3),
  ADD COLUMN "leaseToken" UUID,
  ADD COLUMN "leaseUntil" TIMESTAMP(3);
