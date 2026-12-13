import { isObject, type Json, type JsonObject } from "@/lib/connect-jcs";
import type { MachineDetail } from "../api/types";
import { isAccountName, isDnsLabel } from "../lib/format";
import { fromBase64Url, toBase64Url } from "./bytes";
import { openSignable, policyTime, signingInput, SigningError, type PolicyDraft } from "./document";

export type MeshRange = { proto: "TCP" | "UDP"; from: number; to: number };
export type MeshPorts = "all" | MeshRange[];
export type MeshSource =
  | { type: "owner-machines" | "gateway" | "web-terminal" }
  | { type: "user"; id: string; chainRootKeyId: string }
  | { type: "group" | "role"; id: string };
export type MeshGrant = {
  id: string;
  grantee: MeshSource;
  ports: MeshPorts;
  startsAt: string;
  expiresAt?: string;
  idleExpiry?: number;
  sshAccounts?: string[];
  deviceKey?: string;
};
type MachineIdentity = Pick<
  MachineDetail,
  "id" | "ownerUserId" | "name" | "machineKeyId" | "mine" | "kind"
>;
const only = (obj: JsonObject, keys: string[]) => Object.keys(obj).every((k) => keys.includes(k));
const nonempty = (v: Json | undefined): v is string => typeof v === "string" && v.length > 0;
const timestamp = (v: Json | undefined): v is string =>
  nonempty(v) && Number.isFinite(Date.parse(v)) && policyTime(new Date(v)) === v;
const port = (n: Json | undefined): n is number =>
  typeof n === "number" && Number.isInteger(n) && n > 0 && n <= 65535;
export const groupIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const keyId = (v: Json | undefined) => nonempty(v) && /^sha256:[0-9a-f]{64}$/.test(v);

function isRange(value: Json): value is MeshRange {
  return (
    isObject(value) &&
    only(value, ["proto", "from", "to"]) &&
    (value.proto === "TCP" || value.proto === "UDP") &&
    port(value.from) &&
    port(value.to) &&
    value.to >= value.from
  );
}
export const permitsSSH = (ports: MeshPorts) =>
  ports === "all" || ports.some((r) => r.proto === "TCP" && r.from <= 22 && r.to >= 22);

function validGrant(value: Json, personal: boolean): value is MeshGrant {
  if (
    !isObject(value) ||
    !only(value, [
      "id",
      "grantee",
      "ports",
      "startsAt",
      "expiresAt",
      "idleExpiry",
      "deviceKey",
      "sshAccounts",
    ]) ||
    !nonempty(value.id) ||
    !timestamp(value.startsAt) ||
    (value.expiresAt !== undefined &&
      (!timestamp(value.expiresAt) || value.expiresAt <= value.startsAt)) ||
    (value.deviceKey !== undefined && !keyId(value.deviceKey)) ||
    !isObject(value.grantee)
  )
    return false;
  const { ports, grantee: g, sshAccounts: ssh } = value;
  if (ports !== "all" && (!Array.isArray(ports) || !ports.every(isRange))) return false;
  if (
    ssh !== undefined &&
    (!Array.isArray(ssh) ||
      !ssh.length ||
      new Set(ssh).size !== ssh.length ||
      !ssh.every((s) => typeof s === "string" && isAccountName(s)) ||
      !permitsSSH(ports))
  )
    return false;
  if (g.type === "user" || g.type === "group" || g.type === "role") {
    if (!nonempty(g.id) || !groupIdPattern.test(g.id) || value.idleExpiry !== 30) return false;
    return g.type === "user"
      ? only(g, ["type", "id", "chainRootKeyId"]) && keyId(g.chainRootKeyId)
      : only(g, ["type", "id"]);
  }
  if (!only(g, ["type"]) || value.idleExpiry !== undefined) return false;
  if (g.type === "owner-machines") return personal && value.expiresAt === undefined;
  if (value.deviceKey || ports === "all" || !ports.length) return false;
  if (g.type === "gateway")
    return !ssh && ports.every((r) => r.proto === "TCP" && r.from === r.to && r.from !== 22);
  return (
    g.type === "web-terminal" &&
    !!ssh &&
    ports.length === 1 &&
    ports[0]?.proto === "TCP" &&
    ports[0].from === 22 &&
    ports[0].to === 22
  );
}

function checkGrants(grants: Json | undefined, personal: boolean): asserts grants is MeshGrant[] {
  if (
    !Array.isArray(grants) ||
    !grants.every((g) => validGrant(g, personal)) ||
    new Set(grants.map((g) => g.id)).size !== grants.length ||
    ["gateway", "web-terminal"].some(
      (kind) => grants.filter((g) => g.grantee.type === kind).length > 1,
    )
  )
    throw new SigningError("mesh_review", "有無法辨識的連線規則，已停止簽署。");
}

// Never let an unsupported field or a server-provided salt escape review.
export async function openMeshPolicy(
  machine: MachineIdentity,
  draft: PolicyDraft,
  isAdmin = false,
) {
  const d = await openSignable(draft, "hsulab.machine-policy/2");
  const e = d.enrollment;
  const personal = machine.kind === "PERSONAL";
  if (
    (personal ? !machine.mine : machine.kind !== "LAB" || !isAdmin) ||
    !machine.machineKeyId ||
    !machine.ownerUserId ||
    !isDnsLabel(machine.name) ||
    draft.machineId !== machine.id ||
    d.machine !== machine.id ||
    draft.version !== d.version ||
    !Number.isSafeInteger(draft.version) ||
    draft.version < 1 ||
    (draft.version === 1
      ? draft.prevHash !== "" || d.prevHash !== undefined
      : d.prevHash !== draft.prevHash ||
        !/^[A-Za-z0-9_-]{43}$/.test(draft.prevHash) ||
        toBase64Url(fromBase64Url(draft.prevHash)) !== draft.prevHash) ||
    !isObject(e) ||
    e.owner !== machine.ownerUserId ||
    e.name !== machine.name ||
    e.keyId !== machine.machineKeyId ||
    e.kind !== machine.kind ||
    typeof e.address !== "string" ||
    !only(e, ["owner", "name", "keyId", "kind", "address"]) ||
    !only(d, ["type", "machine", "version", "prevHash", "enrollment", "grants"])
  )
    throw new SigningError("mesh_identity", "機器資料或設定版本不符，請重新開啟設定。");
  const octets = e.address.split(".");
  if (
    octets.length !== 4 ||
    octets[0] !== "10" ||
    octets[1] !== "77" ||
    octets[2] === "0" ||
    e.address === "10.77.255.255" ||
    octets.some((x) => !/^([1-9][0-9]{0,2}|0)$/.test(x) || Number(x) > 255)
  )
    throw new SigningError("mesh_address", "機器位址有誤，請重新取得設定。");
  checkGrants(d.grants, personal);
  const card = await signingInput({
    type: "hsulab.mesh-card/1",
    machine: machine.id,
    enrollment: e,
  });
  return {
    address: e.address,
    version: draft.version,
    grants: structuredClone(d.grants),
    async prepare(grants: MeshGrant[]) {
      const snapshot = structuredClone(grants);
      checkGrants(snapshot, personal);
      const salt = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      const policy = await signingInput({ ...d, grants: snapshot, salt });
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
        grants: snapshot,
      };
    },
  };
}

export type MeshPolicy = Awaited<ReturnType<typeof openMeshPolicy>>;

// The compact initial-enrollment choice may only represent one owner grant.
export async function prepareMeshJoin(machine: MachineIdentity, draft: PolicyDraft) {
  const policy = await openMeshPolicy(machine, draft);
  const g = policy.grants[0];
  if (
    policy.version !== 1 ||
    policy.grants.length !== 1 ||
    !g ||
    g.grantee.type !== "owner-machines" ||
    g.ports !== "all" ||
    g.sshAccounts ||
    g.deviceKey
  )
    throw new SigningError("mesh_review", "請逐項檢視現有授權。");
  const [allow, deny] = await Promise.all([policy.prepare([g]), policy.prepare([])]);
  return { address: policy.address, allow, deny };
}
