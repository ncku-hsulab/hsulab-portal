import type { ConnectScope, Viewer } from "../connect-page";
import type { MachineDetail } from "../api/types";
import type { MachinePage } from "../views";
import { machineRelation } from "./relation";

/** What the viewer may do on this machine; the server enforces the same rules. */
export type Role = {
  /** May sign increases (owner of a personal machine, or a signer of a lab machine). */
  sign: boolean;
  /** Owner, signer or administrator: sees every detail (rev. 4) and may reduce access. */
  manage: boolean;
  /** Holds a grant on someone else's machine. */
  grantee: boolean;
  /**
   * An administrator manages someone else's personal machine from the admin console. Their
   * reductions are administrator actions, so the machine says so (2026-12-09).
   */
  administering: boolean;
};

/**
 * The viewer's role on a machine, given the view they opened it from (`scope`: "console" for
 * 管理主控台, "workspace" for 我的工作區). Administrators manage lab machines everywhere, since a
 * lab machine has no owner. A personal machine that is not theirs is managed by an
 * administrator only from the console; in the member view they see it as its grantee would.
 */
export function roleOf(
  machine: MachineDetail,
  viewer: Viewer,
  scope: ConnectScope = "workspace",
): Role {
  // Connect says whether the viewer's chain is pinned; else read it from the signer list
  // (lab machines pin every admin's chain).
  const pinned = machine.policy?.signers.some((signer) => signer.userId === viewer.id);
  const sign = machine.canSign ?? pinned ?? machine.mine;
  const lab = machine.kind === "LAB";
  const administering = !lab && !machine.mine && viewer.isAdmin && scope === "console";
  return {
    sign,
    manage: lab ? sign || machine.mine || viewer.isAdmin : sign || machine.mine || administering,
    grantee: machineRelation(machine) === "shared",
    administering,
  };
}

/** Pages a member (not a manager) of a machine does not see, and where their address goes instead. */
const managerPages: Partial<Record<MachinePage, MachinePage>> = {
  access: "overview",
  history: "overview",
  activity: "overview",
  settings: "overview",
  people: "ssh",
  person: "ssh",
};

/** The page to show instead of `page`, or null when the viewer may see it. */
export function memberFallback(page: MachinePage, role: Role): MachinePage | null {
  if (role.manage) return null;
  // No grant and no management: only 概覽 (the request-access page) is theirs.
  if (!role.grantee) return page === "overview" ? null : "overview";
  return managerPages[page] ?? null;
}
