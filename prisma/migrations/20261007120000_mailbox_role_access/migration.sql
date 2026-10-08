-- Shared and quarantine mailboxes may grant read or manage access to everyone holding a role.
ALTER TABLE "Mailbox" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE "MailboxRoleAccess" (
  "mailboxId" UUID NOT NULL,
  "roleId" UUID NOT NULL,
  "canManage" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "MailboxRoleAccess_pkey" PRIMARY KEY ("mailboxId", "roleId")
);
CREATE INDEX "MailboxRoleAccess_roleId_idx" ON "MailboxRoleAccess"("roleId");
ALTER TABLE "MailboxRoleAccess" ADD CONSTRAINT "MailboxRoleAccess_mailboxId_fkey"
  FOREIGN KEY ("mailboxId") REFERENCES "Mailbox"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "MailboxRoleAccess" ADD CONSTRAINT "MailboxRoleAccess_roleId_fkey"
  FOREIGN KEY ("roleId") REFERENCES "Role"("id") ON DELETE CASCADE ON UPDATE CASCADE;
