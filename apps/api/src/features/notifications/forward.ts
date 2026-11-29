import type { Prisma } from "../../generated/prisma/client.ts";
import { seal, unseal } from "../../lib/seal.ts";

/**
 * Push buttons that another service completes itself (topics' `remoteActions` of kind
 * `forward`). The service hands Portal a one-time token bound to the subject and recipient;
 * Portal keeps it sealed until the push is delivered, puts it in the encrypted push payload,
 * and the service worker posts it to the service. Portal never calls the service and never
 * stores the service's state. The producer checks the target exactly, the service worker checks
 * it again, and the token travels in the request body, never in the URL.
 */

const PURPOSE = "notification-forward";
const label = (notificationId: string, action: string) => `${notificationId}:${action}`;

export type ForwardInput = { action: string; url: string; token: string; expiresAt: Date };

export async function storeForwards(
  tx: Pick<Prisma.TransactionClient, "notificationForward">,
  secret: string,
  notificationId: string,
  forwards: readonly ForwardInput[],
): Promise<void> {
  if (!forwards.length) return;
  await tx.notificationForward.createMany({
    data: forwards.map((item) => ({
      notificationId,
      action: item.action,
      url: item.url,
      sealed: seal(secret, PURPOSE, label(notificationId, item.action), Buffer.from(item.token)),
      expiresAt: item.expiresAt,
    })),
    skipDuplicates: true,
  });
}

/** The token of a stored forward, or null when it cannot be opened with this secret. */
export function openForward(
  secret: string,
  row: { notificationId: string; action: string; sealed: string },
): string | null {
  const plain = unseal(secret, PURPOSE, label(row.notificationId, row.action), row.sealed);
  return plain ? plain.toString("utf8") : null;
}
