import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";
import { hasAdminRole } from "../../lib/security.ts";

/**
 * D12: a public route may point at a machine service only when the machine's signed policy
 * says `publicRoute: true` for it. Portal cannot verify machine-policy signatures and never
 * calls Connect; Connect sends each machine's verified service set (P5
 * `machine.services_changed`), stored in ConnectMachineService. hsulabd and the relay enforce
 * the signed flag again on every request either way.
 */
export interface MachineServicePolicy {
  /** Why `actorId` may not attach a route to `service` on `machineId`, or null when it may. */
  attachProblem(target: {
    machineId: string;
    service: string;
    actorId: string | null;
  }): Promise<AttachProblem | null>;
}

/**
 * `service_not_public`: the stored set does not allow public routes for it (or the machine or
 * service is unknown). `machine_owner_required`: only the machine's owner (as Connect reports
 * it, `ownerUserId`) and administrators may attach; an unknown owner admits administrators only.
 */
export type AttachProblem = "service_not_public" | "machine_owner_required";

/** The machine services whose current policy allows public routes, as `machineId service`. */
export async function publicServices(
  db: Db | Prisma.TransactionClient,
  machineIds: readonly string[],
): Promise<Set<string>> {
  if (!machineIds.length) return new Set();
  const rows = await db.connectMachineService.findMany({
    where: { machineId: { in: [...new Set(machineIds)] }, publicRoute: true },
    select: { machineId: true, service: true },
  });
  return new Set(rows.map((row) => serviceKey(row.machineId, row.service)));
}

export const serviceKey = (machineId: string, service: string) => `${machineId} ${service}`;

/**
 * The stored service sets: attaching is allowed only when the service is present with
 * `publicRoute: true` (an unknown machine or service is refused), and only to the machine's
 * owner or an administrator (an unknown owner: administrators only).
 */
export function storedServicePolicy(db: Db): MachineServicePolicy {
  return {
    async attachProblem({ machineId, service, actorId }) {
      if (!(await publicServices(db, [machineId])).has(serviceKey(machineId, service)))
        return "service_not_public";
      if (!actorId) return "machine_owner_required";
      const policy = await db.connectMachinePolicy.findUnique({
        where: { machineId },
        select: { ownerUserId: true },
      });
      if (policy?.ownerUserId === actorId) return null;
      const roles = await db.userRole.findMany({
        where: { userId: actorId },
        select: { role: { select: { key: true } } },
      });
      return hasAdminRole({ roles: roles.map((row) => row.role.key) })
        ? null
        : "machine_owner_required";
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
