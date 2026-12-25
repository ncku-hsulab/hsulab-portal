import type { Prisma } from "../../generated/prisma/client.ts";
import { passkeyCanSign, passkeyKeyId } from "./device-link.ts";

type Client = Pick<Prisma.TransactionClient, "connectChainRoot">;
type Member = { id: string; passkeys: { publicKey: Uint8Array }[] };

export type BoundPasskeys = {
  /** Every key that binds the member, the retired root included. */
  publicKeys: Uint8Array[];
  /** The chain root whose Passkey was removed. */
  retiredRoot?: Uint8Array;
};

/**
 * The one answer to "which signing Passkeys bind this member": the registered ones, and the root of the
 * member's chain after its Passkey was removed (PROTOCOL.md 12.35, rule 5). A removed root names the chain
 * and signs nothing new.
 */
export async function boundPasskeys(
  db: Client,
  members: readonly Member[],
): Promise<Map<string, BoundPasskeys>> {
  const retired = await retiredRoots(
    db,
    members.map((member) => member.id),
  );
  return new Map(
    members.map(({ id, passkeys }) => {
      const retiredRoot = retired.get(id);
      const registered = passkeys.map((passkey) => passkey.publicKey).filter(passkeyCanSign);
      return [
        id,
        retiredRoot
          ? { publicKeys: [...registered, retiredRoot], retiredRoot }
          : { publicKeys: registered },
      ];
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
  return new Map(
    roots
      .map((root) => [root.userId, root.retiredPublicKey!] as const)
      .filter(([, publicKey]) => passkeyCanSign(publicKey)),
  );
}
