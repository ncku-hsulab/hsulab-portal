import { isObject, type JsonObject } from "@/lib/connect-jcs";
import type { MachineDetail } from "../api/types";
import { toBase64Url } from "./bytes";
import { openSignable, signingInput, SigningError, type PolicyDraft } from "./document";

const only = (obj: JsonObject, keys: string[]) => Object.keys(obj).every((k) => keys.includes(k));

// This review can describe exactly one optional owner grant. Never sign hidden
// recipients or service grants with this compact sheet.
export async function prepareMeshJoin(
  machine: Pick<MachineDetail, "id" | "ownerUserId" | "name" | "machineKeyId" | "mine" | "kind">,
  draft: PolicyDraft,
) {
  const d = await openSignable(draft, "hsulab.machine-policy/2");
  const e = d.enrollment;
  if (
    !machine.mine ||
    machine.kind !== "PERSONAL" ||
    !machine.machineKeyId ||
    !machine.ownerUserId ||
    draft.machineId !== machine.id ||
    d.machine !== machine.id ||
    draft.version !== d.version ||
    draft.prevHash !== (d.prevHash ?? "") ||
    !isObject(e) ||
    e.owner !== machine.ownerUserId ||
    e.name !== machine.name ||
    e.keyId !== machine.machineKeyId ||
    e.kind !== machine.kind ||
    typeof e.address !== "string" ||
    !only(e, ["owner", "name", "keyId", "kind", "address"]) ||
    !only(d, ["type", "machine", "version", "prevHash", "enrollment", "grants"])
  ) {
    throw new SigningError("mesh_identity", "機器資料不一致，請重新開啟設定。");
  }
  if (draft.version !== 1) throw new SigningError("mesh_existing", "這台機器已設定 Connect 2。");
  const octets = e.address.split(".");
  if (
    octets.length !== 4 ||
    octets[0] !== "10" ||
    octets[1] !== "77" ||
    octets.some((x) => !/^([1-9][0-9]{0,2}|0)$/.test(x) || Number(x) > 255) ||
    octets[2] === "0" ||
    e.address === "10.77.255.255" ||
    draft.prevHash !== "" ||
    d.prevHash !== undefined
  )
    throw new SigningError("mesh_address", "機器位址有誤，請重新取得設定。");
  const grant = Array.isArray(d.grants) && d.grants.length === 1 ? d.grants[0] : null;
  if (
    !isObject(grant) ||
    !only(grant, ["id", "grantee", "ports", "startsAt"]) ||
    typeof grant.id !== "string" ||
    !grant.id ||
    !isObject(grant.grantee) ||
    !only(grant.grantee, ["type"]) ||
    grant.grantee.type !== "owner-machines" ||
    grant.ports !== "all" ||
    typeof grant.startsAt !== "string" ||
    !Number.isFinite(Date.parse(grant.startsAt))
  ) {
    throw new SigningError(
      "mesh_review",
      "請用 hsulab connect machine mesh " + machine.name + " 逐項檢視現有授權。",
    );
  }
  const card = await signingInput({
    type: "hsulab.mesh-card/1",
    machine: machine.id,
    enrollment: e,
  });
  // Only the commitment is signed. The server stores the full private
  // document and uses its hash as the next policy's predecessor.
  async function choice(doc: JsonObject) {
    const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const policy = await signingInput({ ...doc, salt });
    const commitment = await signingInput({
      type: "hsulab.mesh-commitment/1",
      cardHash: card.challenge,
      policyHash: policy.challenge,
    });
    return {
      document: policy.document,
      payload: policy.payload,
      headHash: policy.challenge,
      challengeBytes: commitment.challengeBytes,
    };
  }
  const [allow, deny] = await Promise.all([choice(d), choice({ ...d, grants: [] })]);
  return { address: e.address, allow, deny };
}
