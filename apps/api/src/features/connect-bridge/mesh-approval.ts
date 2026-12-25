import { z } from "@hono/zod-openapi";
import { canonicalBytes, type JsonObject } from "../../../../../packages/connect-jcs.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import { administratorWhere } from "../../lib/administrators.ts";
import { isTransactionWriteConflict, type Db } from "../../lib/db.ts";
import { boundPasskeys, passkeyKeyIds } from "./bound-passkeys.ts";
import type { TrustedMemberKeys } from "./device-chain.ts";
import { passkeyKeyId } from "./device-link.ts";
import { meshSignature, meshSignerPublicKey } from "./mesh-chain.ts";

const keyId = z.string().regex(/^sha256:[0-9a-f]{64}$/);
export const meshSignerRequest = z.strictObject({
  userId: z.uuid(),
  rootKeyId: keyId,
  keyId,
  links: z.array(z.unknown()).max(1024),
});
export const meshDigest = z
  .string()
  .regex(/^[A-Za-z0-9_-]{43}$/)
  .refine((value) => Buffer.from(value, "base64url").toString("base64url") === value);
const approval = meshSignerRequest.extend({
  commitment: z.strictObject({
    type: z.literal("hsulab.mesh-commitment/1"),
    cardHash: meshDigest,
    policyHash: meshDigest,
  }),
  signature: meshSignature,
});
export const meshApprovalRequest = z
  .strictObject({
    machineId: z.uuid(),
    version: z.int().positive(),
    policyHash: meshDigest,
    approval: approval.optional(),
  })
  .openapi("ConnectMeshApprovalRequest");

type Request = z.infer<typeof meshApprovalRequest>;
type Input = z.infer<typeof meshSignerRequest>;
type Signed = Input & { commitment: JsonObject; signature: z.infer<typeof meshSignature> };
type Transaction = Pick<
  Prisma.TransactionClient,
  "connectChainRoot" | "user" | "connectKeyRevocation"
>;

// Both kinds of proof require the same current chain and a live signing key.
// The root only names the chain: it may be revoked or removed from Portal
// (bound-passkeys.ts). Only acceptance of a new LAB policy or group
// additionally requires an administrator and a signature by the exact proven
// key over the canonical commitment.
export async function activeMeshSigner(
  tx: Transaction,
  input: Input | Signed,
  memberKeys: TrustedMemberKeys,
) {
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
  const bound =
    (await boundPasskeys(tx, [{ id: userId, passkeys: user.passkeys }])).get(userId)?.publicKeys ??
    [];
  const rootPublicKey = bound.find((publicKey) => passkeyKeyId(publicKey) === rootKeyId);
  if (!rootPublicKey) return false;
  const revocations = await tx.connectKeyRevocation.findMany({
    where: { userId },
    select: { keyId: true, chainSeq: true, headHash: true },
  });
  return meshSignerPublicKey(
    input,
    {
      rootPublicKey,
      revoked: new Map(revocations.map((row) => [row.keyId, row])),
      registered: new Set(passkeyKeyIds(user.passkeys.map((passkey) => passkey.publicKey))),
      memberKeys,
    },
    signed && {
      payload: Buffer.from(canonicalBytes(signed.commitment)),
      signature: signed.signature,
    },
  );
}

export const approvalSignerFields = {
  userId: true,
  rootKeyId: true,
  keyId: true,
  publicKey: true,
} as const;

type VerifiedApproval = Omit<Signed, "links"> & { publicKey: string };

// Verify even a duplicate submission against the current administrator set.
// The original device chain is never included in the record.
export async function recordApproval(
  db: Db,
  signed: Signed,
  memberKeys: TrustedMemberKeys,
  store: (tx: Prisma.TransactionClient, row: VerifiedApproval) => Promise<"conflict" | "accepted">,
) {
  if (signed.signature.keyId !== signed.keyId) return "denied";
  for (let attempt = 0; ; attempt++) {
    try {
      return await db.$transaction(
        async (tx) => {
          const publicKey = await activeMeshSigner(tx, signed, memberKeys);
          if (!publicKey) return "denied" as const;
          const { userId, rootKeyId, keyId, commitment, signature } = signed;
          return store(tx, { userId, rootKeyId, keyId, publicKey, commitment, signature });
        },
        { isolationLevel: "RepeatableRead" },
      );
    } catch (error) {
      // Concurrent duplicates at RepeatableRead can conflict. Retry the
      // full authorization so a role change also applies to the retry.
      if (attempt > 0 || !isTransactionWriteConflict(error)) throw error;
    }
  }
}

// machineId and version index an opaque hash. Connect verifies both fields
// in the salted policy before calling us, and the daemon rechecks them.
// Never replace a committed row, even if another administrator now signs.
export async function meshApproval(db: Db, request: Request, memberKeys: TrustedMemberKeys) {
  const { machineId, version, policyHash, approval: signed } = request;
  const index = { machineId, version: BigInt(version) };
  if (signed) {
    if (signed.commitment.policyHash !== policyHash) return "denied";
    const result = await recordApproval(db, signed, memberKeys, async (tx, row) => {
      await tx.connectMeshApproval.createMany({
        data: [{ ...index, policyHash, ...row }],
        skipDuplicates: true,
      });
      return "accepted";
    });
    if (result !== "accepted") return result;
  }
  const row = await db.connectMeshApproval.findUnique({
    where: { machineId_version: index },
    select: { ...approvalSignerFields, policyHash: true },
  });
  if (!row) return "denied";
  if (row.policyHash !== policyHash) return "conflict";
  return { type: "hsulab.mesh-approval/1", machineId, version, ...row };
}
