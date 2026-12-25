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

/**
 * Whether removing this Passkey would unbind the member's chain: it is the chain root, and Portal does
 * not hold its revocation yet (PROTOCOL.md 12.34, rule 5).
 */
export async function isUnrevokedRoot(
  db: Client,
  userId: string,
  publicKey: Uint8Array,
): Promise<boolean> {
  const keyId = passkeyKeyId(publicKey);
  const root = await db.connectChainRoot.findUnique({ where: { userId } });
  if (root?.rootKeyId !== keyId) return false;
  // Another member's revocation of the same key says nothing about this chain.
  return !(await db.connectKeyRevocation.findUnique({
    where: { userId_keyId: { userId, keyId } },
  }));
}

async function revokedRetiredRoots(db: Client, userIds: string[]) {
  const roots = await db.connectChainRoot.findMany({
    where: { userId: { in: userIds }, retiredPublicKey: { not: null } },
    select: { userId: true, rootKeyId: true, retiredPublicKey: true },
  });
  const revocations = await db.connectKeyRevocation.findMany({
    where: { OR: roots.map(({ userId, rootKeyId }) => ({ userId, keyId: rootKeyId })) },
    select: { userId: true },
  });
  // A member has one root, so the member alone names the pair.
  const revoked = new Set(revocations.map((row) => row.userId));
  return new Map(
    roots
      .filter((root) => revoked.has(root.userId))
      .map((root) => [root.userId, [root.retiredPublicKey!]]),
  );
}
