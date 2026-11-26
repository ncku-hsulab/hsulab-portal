-- A message's mailbox is derived from its recipient (the mailbox owning that address, or
-- quarantine), so the stored placement and its foreign key go away. Recipients are kept in
-- the same canonical lower-case form as Mailbox.address so equality matching is exact.
UPDATE "MailMessage" SET "recipient" = lower(btrim("recipient")) WHERE "recipient" <> lower(btrim("recipient"));

ALTER TABLE "MailMessage" DROP CONSTRAINT "MailMessage_mailboxId_fkey";
DROP INDEX "MailMessage_mailboxId_receivedAt_id_idx";
ALTER TABLE "MailMessage" DROP COLUMN "mailboxId";

CREATE INDEX "MailMessage_recipient_receivedAt_id_idx" ON "MailMessage"("recipient", "receivedAt", "id");
CREATE INDEX "MailMessage_receivedAt_id_idx" ON "MailMessage"("receivedAt", "id");
