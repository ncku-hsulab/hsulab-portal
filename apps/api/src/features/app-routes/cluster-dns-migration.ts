import { reverse as systemReverse } from "node:dns/promises";
import type { ServiceResolver } from "./cluster-dns.ts";
import {
  cidrContains,
  SERVICE_CIDR,
  serviceName,
  upstreamProblem,
  type Cidr,
} from "./gateway-config.ts";

/**
 * Moves address routes that point at a ClusterIP to the Service's DNS name, so a recreated
 * Service (new ClusterIP) keeps working. Each ClusterIP is mapped through the cluster DNS's
 * reverse record (or an operator's `--map`), and accepted only when the name resolves back to
 * that same address and passes the upstream rules. No Kubernetes API access is needed.
 */

export type MigrationRoute = {
  id: string;
  hostnameLabel: string;
  revision: number;
  upstreamHost: string;
  upstreamPort: number;
};

export type MigrationStep =
  | { route: MigrationRoute; from: string; to: string; via: "reverse" | "map" }
  | { route: MigrationRoute; from: string; skipped: string };

export async function planClusterDnsMigration(
  routes: readonly MigrationRoute[],
  options: {
    resolver: ServiceResolver;
    /** ClusterIP → Service name given by the operator; wins over the reverse record. */
    overrides?: ReadonlyMap<string, string>;
    approved: readonly Cidr[];
    blocked: readonly Cidr[];
    allowAnyUpstream: boolean;
    reverse?: (address: string) => Promise<string[]>;
  },
): Promise<MigrationStep[]> {
  const reverse = options.reverse ?? systemReverse;
  const steps: MigrationStep[] = [];
  for (const route of routes) {
    const from = route.upstreamHost;
    if (!cidrContains(SERVICE_CIDR, from)) continue;
    const given = options.overrides?.get(from);
    let candidates: string[];
    if (given) candidates = [given];
    else {
      try {
        candidates = await reverse(from);
      } catch {
        candidates = [];
      }
    }
    const names = [
      ...new Set(candidates.flatMap((candidate) => serviceName(candidate)?.name ?? [])),
    ];
    if (names.length !== 1) {
      steps.push({
        route,
        from,
        skipped: names.length ? `several Services: ${names.join(", ")}` : "no Service name found",
      });
      continue;
    }
    const to = names[0]!;
    const resolutions = await options.resolver.resolve([to]);
    const answer = resolutions.get(to);
    if (!answer || !("addresses" in answer) || !answer.addresses.includes(from)) {
      steps.push({ route, from, skipped: `${to} does not resolve to ${from}` });
      continue;
    }
    const problem = upstreamProblem(
      to,
      options.approved,
      options.blocked,
      options.allowAnyUpstream,
      resolutions,
    );
    if (problem) {
      steps.push({ route, from, skipped: `${to}: ${problem}` });
      continue;
    }
    steps.push({ route, from, to, via: given ? "map" : "reverse" });
  }
  return steps;
}

/** `--map 10.43.26.155=aldine.aldine.svc` values, checked. */
export function parseOverrides(values: readonly string[]): Map<string, string> {
  const overrides = new Map<string, string>();
  for (const value of values) {
    const [address, name] = value.split("=");
    const service = name ? serviceName(name) : null;
    if (!address || !cidrContains(SERVICE_CIDR, address) || !service)
      throw new Error(`--map needs <ClusterIP>=<service>.<namespace>.svc, got ${value}`);
    overrides.set(address, service.name);
  }
  return overrides;
}
