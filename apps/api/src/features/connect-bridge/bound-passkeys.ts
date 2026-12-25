import type { Prisma } from "../../generated/prisma/client.ts";
import { passkeyCanSign, passkeyKeyId } from "./device-link.ts";

type Client = Pick<Prisma.TransactionClient, "connectChainRoot">;
type Member = { id: string; passkeys: { publicKey: Uint8Array }[] };

/**
 * The one answer to "which signing Passkeys bind this member": the registered ones, and the root of the
 * member's chain after its Passkey was removed (PROTOCOL.md 12.35, rule 5). A removed root names the chain
 * and nothing more. Whether it still signs is up to its revocation, which this does not read.
 */
export async function boundPasskeys(
  db: Client,
  members: readonly Member[],
): Promise<Map<string, Uint8Array[]>> {
  const retired = await retiredRoots(
    db,
    members.map((member) => member.id),
  );
  return new Map(
    members.map(({ id, passkeys }) => {
      const root = retired.get(id);
      const keys = [...passkeys.map((passkey) => passkey.publicKey), ...(root ? [root] : [])];
      return [id, keys.filter(passkeyCanSign)];
    }),
  );
}

/** Key IDs as the directory and the trust anchors list them: unique and sorted. */
export const passkeyKeyIds = (publicKeys: Iterable<Uint8Array>): string[] =>
  [...new Set([...publicKeys].map(passkeyKeyId))].sort();

async function retiredRoots(db: Client, userIds: string[]) {
  const roots = await db.connectChainRoot.findMany({
    where: { userId: { in: userIds }, retiredPublicKey: { not: null } },
    select: { userId: true, retiredPublicKey: true },
  });
  return new Map(roots.map((root) => [root.userId, root.retiredPublicKey!]));
}
