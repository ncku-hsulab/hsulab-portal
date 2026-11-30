/**
 * D12: a public route may point at a machine service only when the machine's signed policy
 * says `publicRoute: true` for it. Portal cannot verify machine-policy signatures and never
 * calls Connect, so the answer comes from whatever Connect exposes to Portal, behind this port.
 * hsulabd and the relay enforce the signed flag again on every request either way.
 */
export interface MachineServicePolicy {
  /** Whether `service` on `machineId` may be attached to a route by `actorId`. */
  allowsPublicRoute(target: {
    machineId: string;
    service: string;
    actorId: string | null;
  }): Promise<boolean>;
}

/**
 * Until Connect exposes the signed `publicRoute` flag to Portal (P1 or a bridge field): no
 * attachment is allowed. Refusing is the safe default; detaching and deleting always work.
 */
export const noPublicRouteSource: MachineServicePolicy = {
  async allowsPublicRoute() {
    return false;
  },
};

/** What a P5 machine event does to the routes attached to that machine. */
export type MachineRouteEvent =
  | {
      type: "addresses_changed";
      services: { service: string; directCandidate: string | null }[];
    }
  | { type: "machine_removed" }
  | { type: "service_removed"; service: string };
