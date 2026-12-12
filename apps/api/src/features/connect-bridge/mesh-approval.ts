import { z } from "@hono/zod-openapi";
import { canonicalBytes } from "../../../../../packages/connect-jcs.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { administratorWhere } from "../../lib/administrators.ts";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { passkeyKeyId, signingPasskeyKeyIds } from "./device-link.ts";
import { meshSignature, meshSignerPublicKey } from "./mesh-chain.ts";

const keyId = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const meshSignerRequest = z.strictObject({
  userId: z.uuid(),
  rootKeyId: keyId,
  keyId,
  links: z.array(z.unknown()).max(1024),
});
const digest = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .refine((value) => Buffer.from(value, "base64url").toString("base64url") === value);
const approval = meshSignerRequest.extend({
  commitment: z.strictObject({
    type: z.literal("hsulab.mesh-commitment/1"),
    cardHash: digest,
    policyHash: digest,
  }),
  signature: meshSignature,
});
export const meshApprovalRequest = z
  .strictObject({
    machineId: z.uuid(),
    version: z.int().positive(),
    policyHash: digest,
    approval: approval.optional(),
  })
  .openapi("ConnectMeshApprovalRequest");

type Request = z.infer<typeof meshApprovalRequest>;
type Input = z.infer<typeof meshSignerRequest>;
type Transaction = Pick<
  Prisma.TransactionClient,
  "connectChainRoot" | "user" | "connectKeyRevocation"
>;

// Both kinds of proof require the same current, unrevoked chain. Only
// acceptance of a new LAB policy additionally requires an administrator
// and a signature by the exact proven key over the canonical commitment.
export async function activeMeshSigner(tx: Transaction, input: Input | z.infer<typeof approval>) {
  const { userId, rootKeyId } = input;
  const signed = "commitment" in input ? input : undefined;
  const root = await tx.connectChainRoot.findUnique({
    where: { userId },
    select: { rootKeyId: true },
  });
  if (root?.rootKeyId !== rootKeyId) return false;
  const user = await tx.user.findFirst({
    where: { ...(signed ? administratorWhere() : {}), id: userId },
    select: { status: true, mfaRecoveryRequired: true, passkeys: { select: { publicKey: true } } },
  });
  if (!user || user.status !== "ACTIVE" || user.mfaRecoveryRequired) return false;
  const rootKey = user.passkeys.find((p) => passkeyKeyId(p.publicKey) === rootKeyId)?.publicKey;
  if (!rootKey) return false;
  const revocations = await tx.connectKeyRevocation.findMany({
    where: { userId },
    select: { keyId: true },
  });
  const revoked = new Set(revocations.map((r) => r.keyId));
  const active = new Set(signingPasskeyKeyIds(user.passkeys.map((p) => p.publicKey)));
  return meshSignerPublicKey(
    input,
    rootKey,
    revoked,
    active,
    signed
      ? {
          payload: Buffer.from(canonicalBytes(signed.commitment)),
          signature: signed.signature,
        }
      : undefined,
  );
}

const select = {
  userId: true,
  rootKeyId: true,
  keyId: true,
  publicKey: true,
  policyHash: true,
} as const;

// machineId and version index an opaque hash. Connect verifies both fields
// in the salted policy before calling us, and the daemon rechecks them.
// Never replace a committed row, even if another administrator now signs.
export async function meshApproval(db: Db, request: Request) {
  const { machineId, version, policyHash, approval: signed } = request;
  const index = { machineId, version: BigInt(version) };
  const where = { machineId_version: index };
  if (signed) {
    if (signed.commitment.policyHash !== policyHash || signed.signature.keyId !== signed.keyId)
      return "denied";
    for (let attempt = 0; ; attempt++) {
      try {
        const verified = await db.$transaction(
          async (tx) => {
            const publicKey = await activeMeshSigner(tx, signed);
            if (!publicKey) return false;
            const { userId, rootKeyId, keyId, commitment, signature } = signed;
            await tx.connectMeshApproval.createMany({
              data: [
                {
                  ...index,
                  policyHash,
                  userId,
                  rootKeyId,
                  keyId,
                  publicKey,
                  commitment,
                  signature,
                },
              ],
              skipDuplicates: true,
            });
            return true;
          },
          { isolationLevel: "RepeatableRead" },
        );
        if (!verified) return "denied";
        break;
      } catch (error) {
        // RepeatableRead may reject concurrent duplicate inserts. Retry the
        // entire authorization rather than trusting the competing request.
        if (attempt > 0 || !isTransactionWriteConflict(error)) throw error;
      }
    }
  }
  const row = await db.connectMeshApproval.findUnique({ where, select });
  if (!row) return "denied";
  if (row.policyHash !== policyHash) return "conflict";
  return { type: "hsulab.mesh-approval/1", machineId, version, ...row };
}
