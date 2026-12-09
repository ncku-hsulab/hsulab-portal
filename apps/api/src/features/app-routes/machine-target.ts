import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { hasAdminRole, effectiveRoles } from "../../lib/security.ts";

/**
 * D12: a public route may point at a machine service only when the machine's signed policy
 * says `publicRoute: true` for it. Portal cannot verify machine-policy signatures and never
 * calls Connect; Connect sends each machine's verified service set (P5
 * `machine.services_changed`), stored in ConnectMachineService. hsulabd and the relay enforce
 * the signed flag again on every request either way.
 *
 * Attaching does not wait for that confirmation: a route to a service that is not (yet) public
 * is saved and waits (`waiting_machine`), left out of every signed configuration until the
 * stored set allows it; then the next compile serves it. Who may attach is still decided at once.
 */
export interface MachineServicePolicy {
  /** Why `actorId` may not attach a route to `service` on `machineId` now, or null when it may. */
  attachProblem(target: {
    machineId: string;
    service: string;
    actorId: string | null;
  }): Promise<AttachProblem | null>;
}

/**
 * Refusals: `machine_owner_required` (only the machine's owner, as Connect reports it in
 * `ownerUserId`, and administrators may attach; a known machine without an owner admits
 * administrators only) and `machine_removed`. Saved but waiting: `service_not_public` (the
 * stored set does not allow public routes for the service yet) and `machine_unknown` (Portal has
 * no set for the machine yet: the route also waits for Connect to name the member its owner).
 */
export type AttachProblem =
  | "service_not_public"
  | "machine_owner_required"
  | "machine_unknown"
  | "machine_removed";

/** The machine services whose current policy allows public routes, as `machineId service`. */
export async function publicServices(
  db: Db | Prisma.TransactionClient,
  machineIds: readonly string[],
): Promise<ReadonlySet<string>> {
  return (await machineConfirmations(db, machineIds)).allowed;
}

export const serviceKey = (machineId: string, service: string) => `${machineId} ${service}`;

/** What the stored sets confirm for some machines: public services and each machine's owner. */
export type MachineConfirmations = {
  allowed: ReadonlySet<string>;
  owners: ReadonlyMap<string, string | null>;
};

export async function machineConfirmations(
  db: Db | Prisma.TransactionClient,
  machineIds: readonly string[],
): Promise<MachineConfirmations> {
  const ids = [...new Set(machineIds)];
  if (!ids.length) return { allowed: new Set(), owners: new Map() };
  const policies = await db.connectMachinePolicy.findMany({
    where: { machineId: { in: ids }, removedAt: null },
    select: {
      machineId: true,
      ownerUserId: true,
      services: { where: { publicRoute: true }, select: { service: true } },
    },
  });
  return {
    allowed: new Set(
      policies.flatMap((policy) =>
        policy.services.map((item) => serviceKey(policy.machineId, item.service)),
      ),
    ),
    owners: new Map(policies.map((policy) => [policy.machineId, policy.ownerUserId])),
  };
}

/** Why a machine route waits for its machine, or null when it may be served (or has no machine). */
export type MachineWait = "service_not_public" | "machine_owner_required";

export function machineWait(
  route: {
    machineId: string | null;
    machineService: string | null;
    machineClaimedBy: string | null;
  },
  confirmed: MachineConfirmations,
): MachineWait | null {
  if (!route.machineId) return null;
  if (!confirmed.allowed.has(serviceKey(route.machineId, route.machineService ?? "")))
    return "service_not_public";
  // Attached before Portal knew the machine: served only once its owner is that member.
  if (route.machineClaimedBy && confirmed.owners.get(route.machineId) !== route.machineClaimedBy)
    return "machine_owner_required";
  return null;
}

/**
 * The stored service sets. A known machine admits its owner and administrators (an unknown owner:
 * administrators only); a machine Portal has not heard of yet admits any member, whose route
 * waits for Connect to confirm both the service and that member as the owner.
 */
export function storedServicePolicy(db: Db): MachineServicePolicy {
  const isAdmin = async (actorId: string) => {
    const actor = await db.user.findUnique({
      where: { id: actorId },
      select: {
        id: true,
        kind: true,
        status: true,
        roles: { select: { role: { select: { key: true } } } },
      },
    });
    if (!actor) return false;
    return hasAdminRole({
      roles: effectiveRoles(
        actor,
        actor.roles.map((row) => row.role.key),
      ),
    });
  };
  return {
    async attachProblem({ machineId, service, actorId }) {
      const policy = await db.connectMachinePolicy.findUnique({
        where: { machineId },
        select: { ownerUserId: true, removedAt: true },
      });
      // Connect never reuses a removed machine's ID: it can never confirm anything again.
      if (policy?.removedAt) return "machine_removed";
      if (!actorId) return "machine_owner_required";
      const admin = policy?.ownerUserId === actorId ? false : await isAdmin(actorId);
      if (!policy) return admin ? "service_not_public" : "machine_unknown";
      if (policy.ownerUserId !== actorId && !admin) return "machine_owner_required";
      return (await publicServices(db, [machineId])).has(serviceKey(machineId, service))
        ? null
        : "service_not_public";
    },
  };
}

/** What a P5 machine event does to the routes attached to that machine. */
export type MachineRouteEvent =
  | {
      type: "addresses_changed";
      services: { service: string; directCandidate: string | null }[];
    }
  | { type: "machine_removed" }
  | { type: "service_removed"; service: string };
