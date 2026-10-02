-- CreateTable
CREATE TABLE "Mailbox" (
    "id" UUID NOT NULL,
    "label" TEXT NOT NULL,
    "address" TEXT,
    "kind" TEXT NOT NULL,
    "ownerId" UUID,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Mailbox_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailboxAccess" (
    "mailboxId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "canManage" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "MailboxAccess_pkey" PRIMARY KEY ("mailboxId","userId")
);

-- CreateTable
CREATE TABLE "MailMessage" (
    "id" UUID NOT NULL,
    "mailboxId" UUID NOT NULL,
    "recipient" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "senderName" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "remoteContentBlocked" BOOLEAN NOT NULL DEFAULT false,
    "parseStatus" TEXT NOT NULL DEFAULT 'raw_only',
    "objectKeys" TEXT[],
    "attachments" JSONB NOT NULL DEFAULT '[]',
    "rawBytes" INTEGER NOT NULL,
    "ready" BOOLEAN NOT NULL DEFAULT false,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "trashedAt" TIMESTAMP(3),
    "purgeAfter" TIMESTAMP(3),
    "purgeLeaseUntil" TIMESTAMP(3),
    "purgedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "MailMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MailUserState" (
    "messageId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "read" BOOLEAN NOT NULL DEFAULT false,
    "starred" BOOLEAN NOT NULL DEFAULT false,
    "archived" BOOLEAN NOT NULL DEFAULT false,
    "version" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MailUserState_pkey" PRIMARY KEY ("messageId","userId")
);

-- CreateIndex
CREATE UNIQUE INDEX "Mailbox_address_key" ON "Mailbox"("address");

-- CreateIndex
CREATE INDEX "MailboxAccess_userId_idx" ON "MailboxAccess"("userId");

-- CreateIndex
CREATE INDEX "MailMessage_mailboxId_receivedAt_id_idx" ON "MailMessage"("mailboxId", "receivedAt", "id");

-- CreateIndex
CREATE INDEX "MailMessage_purgeAfter_purgeLeaseUntil_idx" ON "MailMessage"("purgeAfter", "purgeLeaseUntil");

-- CreateIndex
CREATE INDEX "MailUserState_userId_idx" ON "MailUserState"("userId");

-- AddForeignKey
ALTER TABLE "MailboxAccess" ADD CONSTRAINT "MailboxAccess_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailboxAccess" ADD CONSTRAINT "MailboxAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailMessage" ADD CONSTRAINT "MailMessage_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailUserState" ADD CONSTRAINT "MailUserState_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "MailMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MailUserState" ADD CONSTRAINT "MailUserState_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


ALTER TABLE "Mailbox" ADD CONSTRAINT "Mailbox_kind_owner_check" CHECK (
  (kind = 'personal' AND "ownerId" IS NOT NULL AND address IS NOT NULL) OR
  (kind = 'shared' AND "ownerId" IS NULL AND address IS NOT NULL) OR
  (kind = 'quarantine' AND "ownerId" IS NULL AND address IS NULL)
);
ALTER TABLE "Mailbox" ADD CONSTRAINT "Mailbox_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX "Mailbox_single_quarantine" ON "Mailbox"(kind) WHERE kind = 'quarantine';
ALTER TABLE "MailMessage" ALTER COLUMN "objectKeys" SET NOT NULL;
ALTER TABLE "MailMessage" ADD CONSTRAINT "MailMessage_state_check" CHECK (
  version > 0 AND "rawBytes" BETWEEN 0 AND 26214400 AND "parseStatus" IN ('parsed', 'raw_only')
  AND (("trashedAt" IS NULL AND "purgeAfter" IS NULL AND "purgeLeaseUntil" IS NULL) OR
       ("trashedAt" IS NOT NULL AND "purgeAfter" = "trashedAt" + INTERVAL '30 days'))
);
ALTER TABLE "MailUserState" ADD CONSTRAINT "MailUserState_version_check" CHECK (version >= 0);
