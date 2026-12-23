import type { AppRoute, GatewaySync } from "../client";
import {
  cannotOpen,
  relayOnly,
  urlState,
  type UrlState,
} from "@/features/connect/machines/url-access";
import { useUrlFacts } from "@/features/connect/machines/use-url-access";

/** Whether an online gateway dropped the route's direct address (it then uses the relay). */
export const directRefused = (sync: GatewaySync, routeId: string) =>
  sync.agents.some(
    (agent) =>
      agent.online &&
      agent.routeErrors.some(
        (error) => error.routeId === routeId && error.code === "direct_unavailable",
      ),
  );

/** Whether the machine behind a route lets the gateway in, read from Connect (never stored). */
export function useRouteUrl(
  route: Pick<AppRoute, "id" | "enabled" | "machine">,
  sync: GatewaySync,
) {
  const machineId = route.enabled ? route.machine?.machineId : undefined;
  const facts = useUrlFacts(machineId ? [machineId] : []);
  const machine = (machineId && facts?.machines.get(machineId)) || null;
  const state: UrlState = facts
    ? urlState(route, machine, facts.network, directRefused(sync, route.id))
    : route.machine
      ? "unknown"
      : "ready";
  return { state, machine };
}

/** The entries whose URL cannot open yet, for a list: only routes that need the relay are read. */
export function useUnfinishedEntries(
  routes: readonly AppRoute[],
  sync: GatewaySync | null,
): ReadonlySet<string> {
  const candidates = sync
    ? routes.filter(
        (route) =>
          route.enabled &&
          route.machine &&
          (route.status === "waiting_machine" ||
            relayOnly(route.machine, directRefused(sync, route.id))),
      )
    : [];
  const facts = useUrlFacts(candidates.map((route) => route.machine!.machineId));
  return new Set(
    facts && sync
      ? candidates
          .filter((route) =>
            cannotOpen(
              urlState(
                route,
                facts.machines.get(route.machine!.machineId),
                facts.network,
                directRefused(sync, route.id),
              ),
            ),
          )
          .map((route) => route.applicationId)
      : [],
  );
}
