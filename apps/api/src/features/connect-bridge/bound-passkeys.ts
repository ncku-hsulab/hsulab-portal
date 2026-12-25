import type { Prisma } from "../../generated/prisma/client.ts";
import { passkeyCanSign, passkeyKeyId } from "./device-link.ts";

type Client = Pick<Prisma.TransactionClient, "connectChainRoot" | "connectKeyRevocation">;
type Member = { id: string; passkeys: { publicKey: Uint8Array }[] };

/**
 * The one answer to "which signing Passkeys bind this member": the registered ones, and a removed
 * Passkey that is the member's chain root while its key is revoked for signing (PROTOCOL.md 12.34,
 * rule 5). Such a root only names the chain. A removed root that is not revoked binds nothing.
 */
export async function boundPasskeys(
  db: Client,
  members: readonly Member[],
): Promise<Map<string, Uint8Array[]>> {
  const retired = await revokedRetiredRoots(
    db,
    members.map((member) => member.id),
  );
  return new Map(
    members.map(({ id, passkeys }) => [
      id,
      [...passkeys.map((passkey) => passkey.publicKey), ...(retired.get(id) ?? [])].filter(
        passkeyCanSign,
      ),
    ]),
  );
}

/** Key IDs as the directory and the trust anchors list them: unique and sorted. */
export const passkeyKeyIds = (publicKeys: Iterable<Uint8Array>): string[] =>
  [...new Set([...publicKeys].map(passkeyKeyId))].sort();

async function revokedRetiredRoots(db: Client, userIds: string[]) {
  const roots = await db.connectChainRoot.findMany({
    where: { userId: { in: userIds }, retiredPublicKey: { not: null } },
    select: { userId: true, rootKeyId: true, retiredPublicKey: true },
  });
  const revocations = await db.connectKeyRevocation.findMany({
    where: { keyId: { in: roots.map((root) => root.rootKeyId) } },
    select: { keyId: true, userId: true },
  });
  const revokedBy = new Map(revocations.map((row) => [row.keyId, row.userId]));
  return new Map(
    roots
      .filter((root) => revokedBy.get(root.rootKeyId) === root.userId)
      .map((root) => [root.userId, [root.retiredPublicKey!]]),
  );
}
