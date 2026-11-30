import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";

/**
 * D12: a public route may point at a machine service only when the machine's signed policy
 * says `publicRoute: true` for it. Portal cannot verify machine-policy signatures and never
 * calls Connect; Connect sends each machine's verified service set (P5
 * `machine.services_changed`), stored in ConnectMachineService. hsulabd and the relay enforce
 * the signed flag again on every request either way.
 */
export interface MachineServicePolicy {
  /** Whether `service` on `machineId` may be attached to a route by `actorId`. */
  allowsPublicRoute(target: {
    machineId: string;
    service: string;
    actorId: string | null;
  }): Promise<boolean>;
}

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
 * `publicRoute: true`. An unknown machine or service is refused.
 */
export function storedServicePolicy(db: Db): MachineServicePolicy {
  return {
    async allowsPublicRoute({ machineId, service }) {
      return (await publicServices(db, [machineId])).has(serviceKey(machineId, service));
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
