import { getPolicyDraft } from "../api/client";
import { isConnectError } from "../api/request";
import type { MachineDetail } from "../api/types";
import { STREAM_DOWN_REFRESH_MS, useConnect } from "../lib/query";
import { openMeshPolicy, type MeshGrant, type MeshPolicy } from "../signing/mesh";

/*
 * Who may connect to a machine is its Mesh policy, which only its signer can read in full. One
 * read, shared by 分享, SSH 與終端機, a service and the signing sheet.
 */

/** Who may sign the Mesh policy: a signer who owns the machine; a lab machine's administrators. */
export const canSignMesh = (machine: Pick<MachineDetail, "capabilities" | "kind" | "mine">) =>
  machine.capabilities.includes("sign") && (machine.kind === "LAB" || machine.mine);

export type MeshState = {
  policy: MeshPolicy;
  /** Every rule of the next draft. Before the machine joined they are only a proposal. */
  grants: MeshGrant[];
  /** The machine has a signed Mesh policy. */
  joined: boolean;
  /**
   * Signed for an earlier identity of the machine, or by a key revoked since: nothing applies until
   * it is signed again.
   */
  renewed: boolean;
  /** Why it is `renewed`: the key that signed it is revoked. */
  signerRevoked: boolean;
};

/** What is known of the rules of a machine that has none yet, also while none can be proposed. */
export type MeshRules = Pick<MeshState, "grants" | "joined" | "renewed">;
export const notJoined: MeshRules = { grants: [], joined: false, renewed: false };

/** The reason to sign again when the signer is gone, not the machine's data. */
export const SIGNER_REVOKED = "原本簽署的裝置已停止簽署";

const PEOPLE = ["user", "role", "group"];

/** The signer's own read of the Mesh policy; null when Connect says this person does not sign it. */
export async function readMesh(
  machine: MachineDetail,
  signal?: AbortSignal,
): Promise<MeshState | null> {
  if (!canSignMesh(machine)) return null;
  try {
    const draft = await getPolicyDraft(machine.id, "mesh", signal);
    // Connect hands out a lab machine's draft only to a current administrator.
    const policy = await openMeshPolicy(machine, draft, machine.kind === "LAB");
    // The draft still names shares whose time passed; signing them again would list them as live.
    const now = Date.now();
    const grants = policy.grants.filter(
      (grant) =>
        !PEOPLE.includes(grant.grantee.type) ||
        !grant.expiresAt ||
        Date.parse(grant.expiresAt) > now,
    );
    return {
      policy,
      grants,
      joined: policy.version > 1,
      renewed: draft.enrollmentChanged || draft.signerRevoked,
      signerRevoked: draft.signerRevoked,
    };
  } catch (failure) {
    if (isConnectError(failure) && failure.httpStatus === 403) return null;
    throw failure;
  }
}

/** `readMesh` for a page; nothing is read for someone who does not sign, or before the machine is. */
export function useMesh(machine: MachineDetail | null, enabled = true) {
  const id = machine?.id ?? null;
  return useConnect(["machine", id, "mesh"], (signal) => readMesh(machine!, signal), {
    enabled: enabled && machine !== null && canSignMesh(machine),
    fallbackMs: STREAM_DOWN_REFRESH_MS,
  });
}
