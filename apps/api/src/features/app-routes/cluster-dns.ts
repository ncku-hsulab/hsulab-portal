import { Resolver } from "node:dns/promises";
import { hostAddresses, serviceNames, type ServiceResolution } from "./gateway-config.ts";

/**
 * Resolves Kubernetes Service names for route upstreams (Portal on save, probe and compile; the
 * gateway agent on every configuration check). A CNAME answer (an ExternalName Service) is never
 * followed. A definite "no such name" is `missing`; a DNS failure keeps the last answer this
 * process saw for the name, so a DNS blip never drops a route that was being served.
 */
export type ServiceLookup = {
  cname(name: string): Promise<string[]>;
  a(name: string): Promise<string[]>;
  aaaa(name: string): Promise<string[]>;
};

/** "No such record" answers; anything else is a failure of DNS itself. */
const ABSENT = new Set(["ENODATA", "ENOTFOUND", "NXDOMAIN"]);
const absent = (error: unknown) =>
  ABSENT.has(String((error as { code?: unknown } | null)?.code ?? ""));

function systemLookup(): ServiceLookup {
  const resolver = new Resolver({ timeout: 2_000, tries: 2 });
  return {
    cname: (name) => resolver.resolveCname(name),
    a: (name) => resolver.resolve4(name),
    aaaa: (name) => resolver.resolve6(name),
  };
}

/** One record type; [] when the name has none, throws when DNS failed. */
async function records(query: (name: string) => Promise<string[]>, name: string) {
  try {
    return await query(name);
  } catch (error) {
    if (absent(error)) return [];
    throw error;
  }
}

export function createServiceResolver(lookup: ServiceLookup = systemLookup()) {
  const lastGood = new Map<string, ServiceResolution>();
  async function resolveOne(name: string): Promise<ServiceResolution> {
    try {
      if ((await records(lookup.cname, name)).length) return { problem: "alias" };
      const [v4, v6] = await Promise.all([records(lookup.a, name), records(lookup.aaaa, name)]);
      const addresses = [...v4, ...v6].sort();
      const answer: ServiceResolution = addresses.length ? { addresses } : { problem: "missing" };
      lastGood.set(name, answer);
      return answer;
    } catch {
      return lastGood.get(name) ?? { problem: "missing" };
    }
  }
  return {
    /** Each name (stored form) with what it resolves to now. */
    async resolve(names: Iterable<string>): Promise<Map<string, ServiceResolution>> {
      const unique = [...new Set(names)];
      const answers = await Promise.all(unique.map(resolveOne));
      return new Map(unique.map((name, index) => [name, answers[index]!]));
    },
  };
}

export type ServiceResolver = ReturnType<typeof createServiceResolver>;

/** The process-wide resolver (one cache per process). */
export const serviceResolver: ServiceResolver = createServiceResolver();

/**
 * The addresses each of these upstream hosts reaches: an IP itself, a Service name what it
 * resolves to now ([] when it does not resolve).
 */
export async function upstreamAddresses(
  hosts: Iterable<string | null | undefined>,
  resolver: ServiceResolver = serviceResolver,
): Promise<(host: string | null | undefined) => readonly string[]> {
  const names = serviceNames(hosts);
  const resolutions = names.length ? await resolver.resolve(names) : new Map();
  return (host) => (host ? (hostAddresses(host, resolutions) ?? []) : []);
}
