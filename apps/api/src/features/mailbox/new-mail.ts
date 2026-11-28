import type { Prisma } from "../../generated/prisma/client.ts";
import { mailboxNewMessage } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import { mailPlacement } from "./placement.ts";

/**
 * Everyone who may read a mailbox right now, in one query. The same rule as `mailboxWhere`
 * (access.ts): an enabled mailbox; a personal one only for its owner with an access row;
 * shared and quarantine ones for explicit grants and every holder of a granted role. Only
 * active accounts are returned.
 */
export async function mailboxReaders(
  tx: Pick<Prisma.TransactionClient, "$queryRaw">,
  mailboxId: string,
): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT u."id"::text AS "id" FROM "User" u
    WHERE u."status" = 'ACTIVE' AND u."id" IN (
      SELECT a."userId" FROM "MailboxAccess" a
      JOIN "Mailbox" m ON m."id" = a."mailboxId"
      WHERE m."id" = ${mailboxId}::uuid AND m."enabled"
        AND (m."kind" <> 'personal' OR a."userId" = m."ownerId")
      UNION
      SELECT ur."userId" FROM "MailboxRoleAccess" r
      JOIN "Mailbox" m ON m."id" = r."mailboxId"
      JOIN "UserRole" ur ON ur."roleId" = r."roleId"
      WHERE m."id" = ${mailboxId}::uuid AND m."enabled" AND m."kind" <> 'personal'
    )
    ORDER BY u."id"`;
  return rows.map((row) => row.id);
}

/**
 * One notification per reader of the mailbox a message was placed in (quarantine included),
 * written in the transaction that publishes the message. Sender and subject only, never the
 * body; retries add nothing (one per message and reader).
 */
export async function noticeNewMail(
  tx: Prisma.TransactionClient,
  message: { id: string; recipient: string; sender: string; senderName: string; subject: string },
): Promise<number> {
  const mailboxId = (await mailPlacement(tx)).mailboxOf(message.recipient);
  if (!mailboxId) return 0;
  const box = await tx.mailbox.findUnique({
    where: { id: mailboxId },
    select: { address: true, label: true },
  });
  const readers = await mailboxReaders(tx, mailboxId);
  if (!box || !readers.length) return 0;
  return notify(tx, mailboxNewMessage, {
    recipients: readers,
    subject: { type: "mail_message", id: message.id },
    data: {
      address: box.address,
      label: box.label,
      recipient: message.recipient,
      senderName: message.senderName,
      sender: message.sender,
      subject: message.subject,
    },
    dedupeKey: `mailbox.new_message:${message.id}`,
  });
}
