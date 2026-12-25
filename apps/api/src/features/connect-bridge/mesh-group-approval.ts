import { z } from "@hono/zod-openapi";
import { createHash } from "node:crypto";
import { canonicalBytes } from "../../../../../packages/connect-jcs.ts";
import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import type { TrustedMemberKeys } from "./device-chain.ts";
import {
  approvalSignerFields,
  meshDigest,
  meshSignerRequest,
  recordApproval,
} from "./mesh-approval.ts";
import { meshSignature } from "./mesh-chain.ts";

const groupRef = { groupId: z.uuid(), version: z.int().positive() };
const approval = meshSignerRequest.extend({
  commitment: z.strictObject({
    type: z.literal("hsulab.mesh-group-commitment/1"),
    ...groupRef,
    prevHash: meshDigest.optional(),
    nameHash: meshDigest,
    membersRoot: meshDigest,
  }),
  signature: meshSignature,
});
export const meshGroupApprovalRequest = z
  .strictObject({
    ...groupRef,
    groupHash: meshDigest,
    approval: approval.optional(),
  })
  .openapi("ConnectMeshGroupApprovalRequest");

function currentGroup(
  db: Pick<Prisma.TransactionClient, "connectMeshGroupApproval">,
  groupId: string,
) {
  return db.connectMeshGroupApproval.findFirst({
    where: { groupId },
    orderBy: { version: "desc" },
    select: { ...approvalSignerFields, version: true, groupHash: true },
  });
}

// Unlike a machine policy history, a superseded membership must never
// acquire a new ten-minute proof, including through a duplicate write.
export async function meshGroupApproval(
  db: Db,
  request: z.infer<typeof meshGroupApprovalRequest>,
  memberKeys: TrustedMemberKeys,
) {
  const { groupId, version, groupHash, approval: signed } = request;
  const dbVersion = BigInt(version);
  if (signed) {
    const { prevHash, ...base } = signed.commitment;
    const commitment = prevHash === undefined ? base : { ...base, prevHash };
    if (
      base.groupId !== groupId ||
      base.version !== version ||
      createHash("sha256").update(canonicalBytes(commitment)).digest("base64url") !== groupHash
    )
      return "denied";
    const result = await recordApproval(
      db,
      { ...signed, commitment },
      memberKeys,
      async (tx, row) => {
        const head = await currentGroup(tx, groupId);
        if (head?.version === dbVersion)
          return head.groupHash === groupHash ? "accepted" : "conflict";
        if (dbVersion !== (head?.version ?? 0n) + 1n || prevHash !== head?.groupHash)
          return "conflict";
        await tx.connectMeshGroupApproval.createMany({
          data: [{ groupId, version: dbVersion, groupHash, ...row }],
          skipDuplicates: true,
        });
        return "accepted";
      },
    );
    if (result !== "accepted") return result;
  }
  // Re-read after commit to resolve concurrent submissions by the stored head.
  const head = await currentGroup(db, groupId);
  if (!head) return "denied";
  if (head.version !== dbVersion || head.groupHash !== groupHash) return "conflict";
  const { userId, rootKeyId, keyId, publicKey } = head;
  return {
    type: "hsulab.mesh-group-approval/1",
    groupId,
    version,
    groupHash,
    userId,
    rootKeyId,
    keyId,
    publicKey,
  };
}
