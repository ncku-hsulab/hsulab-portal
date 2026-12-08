import type { Machine } from "../api/types";

/**
 * How a machine relates to the viewer, for the lists and the role of a machine page.
 * A lab machine is always "lab": never shared with me, never a grantee role, even when the
 * viewer holds permissions on it (an administrator's SSH is display only, PROTOCOL.md 12.7).
 */
export type MachineRelation = "own" | "lab" | "shared" | "other";

export type Relatable = Pick<Machine, "kind" | "mine" | "permissions"> & {
  /** MachineDetail only: "admin" for an administrator without a grant. */
  grantId?: string | null;
};

export function machineRelation(machine: Relatable): MachineRelation {
  if (machine.kind === "LAB") return "lab";
  if (machine.mine) return "own";
  if (machine.permissions.length > 0 || (machine.grantId != null && machine.grantId !== "admin"))
    return "shared";
  return "other";
}

/** The viewer has something on the machine: it is theirs, or a permission is listed for them. */
export const reachesMachine = (machine: Pick<Machine, "mine" | "permissions">) =>
  machine.mine || machine.permissions.length > 0;
