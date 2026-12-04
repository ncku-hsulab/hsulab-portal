import { z } from "@hono/zod-openapi";
import type { Prisma } from "../../generated/prisma/client.ts";
import { automationSigned } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";

/** P3 topic: Connect accepted a document signed by an automation account's chain key. */
export const AUTOMATION_SIGNED_TOPIC = "connect.automation_signed";

export const automationSignedData = z
  .object({
    documentKind: z.string().max(80),
    deviceLabel: z.string().max(80),
    machineName: z.string().max(120).optional(),
  })
  .strict();

type Signer = { id: string; username: string; displayName: string };

/**
 * Every signature is one audit row; administrators get one notice per account per clock hour,
 * whose count rises in place as more signatures arrive (a test run signs dozens of times).
 */
export async function recordAutomationSignature(
  tx: Prisma.TransactionClient,
  signer: Signer,
  data: z.infer<typeof automationSignedData>,
  eventId: string,
  now: Date,
): Promise<void> {
  await tx.auditEvent.create({
    data: {
      actorId: signer.id,
      action: AUTOMATION_SIGNED_TOPIC,
      targetType: "user",
      targetId: signer.id,
      outcome: "success",
      detail: { ...data, event: eventId },
    },
  });
  const dedupeKey = `${automationSigned.key}:${signer.id}:${now.toISOString().slice(0, 13)}`;
  const created = await notify(tx, automationSigned, {
    recipients: await adminRecipients(tx),
    subject: { type: "user", id: signer.id },
    actorId: signer.id,
    data: { username: signer.username, displayName: signer.displayName, count: 1 },
    dedupeKey,
  });
  if (created) return;
  // This hour's notice exists: count this signature on it (each administrator's copy).
  await tx.$executeRaw`
    UPDATE "Notification"
    SET "data" = jsonb_set("data", '{count}', to_jsonb(COALESCE(("data"->>'count')::int, 1) + 1))
    WHERE starts_with("dedupeKey", ${`${dedupeKey}:`})`;
}
