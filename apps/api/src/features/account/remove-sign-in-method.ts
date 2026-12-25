import type { User } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { providerEnum, type ProviderKey } from "../auth/oauth.ts";
import { isUnrevokedRoot } from "../connect-bridge/bound-passkeys.ts";
import { passkeyKeyId } from "../connect-bridge/device-link.ts";
import { dropUnopenableNasVault } from "../nas/vault.ts";
import { linkedAccountChanged, passkeyRemoved } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";

type Method = { kind: "passkey"; id: string } | { kind: "identity"; provider: ProviderKey };

/** Keep a verified email or another configured primary sign-in method, including concurrent removals. */
export async function removeSignInMethod(
  db: Db,
  userId: string,
  method: Method,
  enabledProviders: ProviderKey[],
  /** The sign-in that removes it: its own device gets no push about it. */
  sessionId?: string,
): Promise<"removed" | "not_found" | "last_sign_in_method" | "signing_not_stopped"> {
  return db.$transaction(async (tx) => {
    // Both removal routes lock the same account before reading credentials; counts see prior commits.
    const [user] = await tx.$queryRaw<Array<Pick<User, "status" | "emailVerifiedAt">>>`
      SELECT "status", "emailVerifiedAt" FROM "User" WHERE "id" = ${userId}::uuid FOR UPDATE
    `;
    if (!user || user.status !== "ACTIVE") return "not_found";
    const credential =
      method.kind === "passkey"
        ? await tx.passkeyCredential.findFirst({ where: { id: method.id, userId } })
        : await tx.externalIdentity.findUnique({
            where: { userId_provider: { userId, provider: providerEnum[method.provider] } },
          });
    if (!credential) return "not_found";
    if (
      !user.emailVerifiedAt &&
      (method.kind === "passkey" || enabledProviders.includes(method.provider))
    ) {
      const passkeys = await tx.passkeyCredential.count({
        where: { userId, ...(method.kind === "passkey" ? { id: { not: credential.id } } : {}) },
      });
      const identities = await tx.externalIdentity.count({
        where: {
          userId,
          provider: { in: enabledProviders.map((key) => providerEnum[key]) },
          ...(method.kind === "identity" ? { id: { not: credential.id } } : {}),
        },
      });
      if (passkeys + identities === 0) return "last_sign_in_method";
    }
    const isPasskey = method.kind === "passkey";
    // Without its revocation, a removed root would leave the member's machines with no owner they accept.
    if ("publicKey" in credential && (await isUnrevokedRoot(tx, userId, credential.publicKey)))
      return "signing_not_stopped";
    if (isPasskey) {
      // Its wrap of the NAS password goes with it; a copy nothing can open goes too.
      const removed = await tx.passkeyCredential.delete({ where: { id: credential.id } });
      // A chain root still names its chain after it is removed, so its public key stays with the root.
      await tx.connectChainRoot.updateMany({
        where: { userId, rootKeyId: passkeyKeyId(removed.publicKey) },
        data: { retiredPublicKey: removed.publicKey },
      });
      await dropUnopenableNasVault(tx, userId);
    } else await tx.externalIdentity.delete({ where: { id: credential.id } });
    await tx.auditEvent.create({
      data: {
        actorId: userId,
        action: isPasskey ? "passkey.revoke" : "identity.unlink",
        targetType: isPasskey ? "passkey" : "identity",
        targetId:
          method.kind === "identity" && "providerUserId" in credential
            ? `${method.provider}:${credential.providerUserId}`
            : credential.id,
        outcome: "success",
      },
    });
    if (method.kind === "passkey")
      await notify(tx, passkeyRemoved, {
        recipients: [userId],
        subject: { type: "passkey", id: credential.id },
        data: { name: "nickname" in credential ? credential.nickname : null },
        dedupeKey: `security.passkey_removed:${credential.id}`,
        originSessions: [sessionId],
      });
    else
      await notify(tx, linkedAccountChanged, {
        recipients: [userId],
        subject: { type: "identity", id: credential.id },
        data: { provider: method.provider, change: "unlinked" },
        dedupeKey: `security.linked_account_changed:unlinked:${credential.id}`,
        originSessions: [sessionId],
      });
    return "removed";
  });
}
