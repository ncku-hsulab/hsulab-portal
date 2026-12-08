-- Deleting a member (2026-12-08): their Portal-managed NAS account is deleted too, after its
-- home folder is moved into an administrators-only backup folder kept 30 days. The queue row has
-- no foreign key so it outlives the deleted user. Additive.
CREATE TABLE "NasDeletion" (
    "id" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "username" TEXT NOT NULL,
    "nasUid" INTEGER,
    "notBefore" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "backupPath" TEXT,
    "backupTaskId" VARCHAR(200),
    "deleteSentAt" TIMESTAMP(3),
    "doneAt" TIMESTAMP(3),
    "outcome" VARCHAR(20),
    "backupRemovedAt" TIMESTAMP(3),
    "errorCode" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leaseToken" UUID,
    "leaseUntil" TIMESTAMP(3),
    "requestedById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NasDeletion_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "NasDeletion_userId_key" ON "NasDeletion"("userId");
CREATE INDEX "NasDeletion_nextAttemptAt_idx" ON "NasDeletion"("nextAttemptAt");

-- A queued deletion wakes the NAS job at once.
CREATE TRIGGER "jobs_notify_nas_deletion" AFTER INSERT ON "NasDeletion"
  FOR EACH STATEMENT EXECUTE FUNCTION "jobs_notify"('nas');
