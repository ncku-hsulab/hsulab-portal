import type { Grantee, MachineDetail } from "../api/types";
import type { Names } from "../signing/describe";

export function namesFor(machine: MachineDetail): Names {
  return {
    machine: machine.name,
    person: (grantee: Grantee) => personName(machine, grantee),
    device: (keyId) =>
      machine.grants.find((grant) => grant.deviceKeyId === keyId)?.deviceLabel ?? undefined,
  };
}

export function personName(machine: MachineDetail, grantee: Grantee): string {
  const grant = machine.grants.find(
    (item) => item.grantee.id === grantee.id && item.grantee.type === grantee.type,
  );
  if (grant?.granteeName)
    return grantee.type === "role" ? `角色 ${grant.granteeName}` : grant.granteeName;
  if (machine.ownerName && machine.ownerUserId === grantee.id) return machine.ownerName;
  const signer = machine.policy?.signers.find((item) => item.userId === grantee.id);
  if (signer?.name) return signer.name;
  return grantee.type === "role"
    ? `角色 ${grantee.id.slice(0, 8)}`
    : `成員 ${grantee.id.slice(0, 8)}`;
}
