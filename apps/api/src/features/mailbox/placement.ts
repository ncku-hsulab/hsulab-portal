import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";

/** Addresses are compared in one canonical form, both when stored and when matched. */
export const canonicalAddress = (address: string) => address.trim().toLowerCase();

type Box = { id: string; address: string | null; kind: string };

/**
 * Where a message lives is derived from its recipient on every read and never stored: the
 * mailbox that owns that address (enabled or not — disabling only hides it), otherwise
 * quarantine. Creating, re-addressing or removing a mailbox therefore takes effect for every
 * message at once, with nothing to move, re-run or drift out of sync.
 *
 * The mailbox table is small (one row per address), so it is read once per request and the
 * message filter becomes `recipient = …` / `recipient NOT IN (…)`, served by the
 * (recipient, receivedAt, id) index.
 */
export async function mailPlacement(db: Db | Prisma.TransactionClient) {
  const boxes = await db.mailbox.findMany({
    select: { id: true, address: true, kind: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const owners = new Map<string, string>();
  for (const box of boxes) if (box.address) owners.set(box.address, box.id);
  const quarantineId = boxes.find((box) => !box.address && box.kind === "quarantine")?.id ?? null;
  const unclaimed: Prisma.MailMessageWhereInput = { recipient: { notIn: [...owners.keys()] } };

  /** The messages one mailbox shows. */
  const of = (box: Box): Prisma.MailMessageWhereInput =>
    box.address
      ? { recipient: box.address }
      : box.id === quarantineId
        ? unclaimed
        : { id: { in: [] } };

  return {
    quarantineId,
    of,
    /** The mailbox a message belongs to right now. */
    mailboxOf: (recipient: string) => owners.get(recipient) ?? quarantineId,
    /** Messages in any of these mailboxes (none when the list is empty). */
    within: (list: readonly Box[]): Prisma.MailMessageWhereInput =>
      list.length ? { OR: list.map(of) } : { id: { in: [] } },
  };
}

export type MailPlacement = Awaited<ReturnType<typeof mailPlacement>>;
