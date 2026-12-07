import { BlockList, isIP } from "node:net";
import type { Config } from "../../lib/config.ts";
import { CUSTOM_HOST } from "./gateway-config.ts";

/**
 * Custom domains: any route may be served at a host of the owner's choosing instead of
 * `<label>.<suffix>` (2026-12-08). The owner points the name's DNS A record at the public
 * address (DNS only, never proxied); Portal checks that before the host goes live. Names under
 * the lab's own domains (`APP_ROUTE_LAB_DOMAINS`) only administrators give a route.
 */

/** Lowercase, without a trailing dot. */
export const normalizeHost = (host: string) => host.trim().toLowerCase().replace(/\.$/, "");

export type CustomHostProblem =
  | "custom_host_invalid"
  | "custom_host_reserved"
  | "custom_host_needs_wan";

const under = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/**
 * Why a host cannot be a route's custom host, or null. Never an IP address, never a route
 * suffix or a name under one (those are `<label>` routes under the suffix's wildcard), never
 * one of the hosts the platform serves itself.
 */
export function customHostProblem(
  host: string,
  context: { suffixes: readonly string[]; reserved: readonly string[] },
): Exclude<CustomHostProblem, "custom_host_needs_wan"> | null {
  if (isIP(host) || !CUSTOM_HOST.test(host)) return "custom_host_invalid";
  if (context.suffixes.some((suffix) => under(host, suffix))) return "custom_host_reserved";
  if (context.reserved.includes(host)) return "custom_host_reserved";
  return null;
}

/** A name under one of the lab's domains: only administrators set or change it. */
export const labHost = (host: string | null | undefined, domains: readonly string[]) =>
  host != null && domains.some((domain) => under(host, domain));

/**
 * Hosts the platform serves itself and no route may take: Portal and its issuers, Connect, the
 * website, the NAS, mail and storage endpoints, and each lab domain's apex (the website).
 */
export function reservedHosts(config: Config): string[] {
  const origins = [
    config.PUBLIC_ORIGIN,
    config.OIDC_ISSUER,
    config.SAML_ISSUER,
    config.CONNECT_AUDIENCE,
    config.WEBSITE_API_RESOURCE,
    config.PROBE_WEBSITE_URL,
    config.NAS_DSM_URL,
    config.NAS_API_ORIGIN,
    config.MAILBOX_WORKER_ORIGIN,
    config.MAIL_WORKER_URL,
    config.S3_ENDPOINT,
    config.PROMETHEUS_URL,
  ];
  const hosts = origins
    .filter((origin): origin is string => Boolean(origin))
    .map((origin) => new URL(origin).hostname.toLowerCase());
  return [...new Set([...hosts, ...config.APP_ROUTE_LAB_DOMAINS])];
}

/** The A and AAAA records a name has, as public resolvers answer. */
export type HostRecords = { a: string[]; aaaa: string[] };
/** Looks a name up; rejects when no resolver answered. */
export type HostLookup = (host: string) => Promise<HostRecords>;

export type HostDnsCheck =
  | { ok: true; host: string; expected: string; found: string[] }
  | {
      ok: false;
      host: string;
      expected: string;
      /** What the name points to now (A, then AAAA); empty when it has no record. */
      found: string[];
      /** `missing`: no record; `mismatch`: points elsewhere; `unreachable`: no resolver answered. */
      reason: "missing" | "mismatch" | "unreachable";
      /** Some address is Cloudflare's: the record is proxied (orange cloud). */
      proxied: boolean;
    };

/** Cloudflare's published IPv4/IPv6 ranges (as the shared Traefik trusts, 2026-11-05). */
const cloudflare = new BlockList();
for (const range of [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
]) {
  const [address = "", prefix = ""] = range.split("/");
  cloudflare.addSubnet(address, Number(prefix), isIP(address) === 6 ? "ipv6" : "ipv4");
}
const isCloudflare = (address: string) =>
  cloudflare.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");

/**
 * Whether `host` resolves to exactly `expected` and nothing else: one A record with the public
 * address and no AAAA record (an IPv6 address would take visitors and the certificate check
 * elsewhere).
 */
export async function checkHostDns(
  host: string,
  expected: string,
  lookup: HostLookup,
): Promise<HostDnsCheck> {
  let records: HostRecords;
  try {
    records = await lookup(host);
  } catch {
    return { ok: false, host, expected, found: [], reason: "unreachable", proxied: false };
  }
  const found = [...new Set([...records.a, ...records.aaaa])];
  if (
    records.a.length &&
    records.a.every((address) => address === expected) &&
    !records.aaaa.length
  )
    return { ok: true, host, expected, found };
  return {
    ok: false,
    host,
    expected,
    found,
    reason: found.length ? "mismatch" : "missing",
    proxied: found.some(isCloudflare),
  };
}

/** Public DNS-over-HTTPS resolvers (Portal's egress allows HTTPS, not port 53). */
const RESOLVERS = ["https://cloudflare-dns.com/dns-query", "https://dns.google/resolve"];
const LOOKUP_TIMEOUT_MS = 4000;
const A = 1;
const AAAA = 28;

async function dohRecords(resolver: string, host: string, type: "A" | "AAAA", signal: AbortSignal) {
  const url = new URL(resolver);
  url.searchParams.set("name", host);
  url.searchParams.set("type", type);
  const response = await fetch(url, { headers: { accept: "application/dns-json" }, signal });
  if (!response.ok) throw new Error(`resolver answered ${response.status}`);
  const body = (await response.json()) as {
    Status?: unknown;
    Answer?: { type?: unknown; data?: unknown }[];
  };
  // NOERROR or NXDOMAIN are answers; anything else (SERVFAIL) is not.
  if (body.Status !== 0 && body.Status !== 3) throw new Error("resolver failed");
  const wanted = type === "A" ? A : AAAA;
  return (body.Answer ?? []).flatMap((record) =>
    record.type === wanted &&
    typeof record.data === "string" &&
    isIP(record.data) === (type === "A" ? 4 : 6)
      ? [record.data.toLowerCase()]
      : [],
  );
}

/**
 * Asks Cloudflare's and Google's public resolvers at once (DNS over HTTPS, a few seconds at
 * most). Every resolver that answers counts: a record one of them still has from before a
 * change keeps the name from passing until both agree.
 */
export const publicDnsLookup: HostLookup = async (host) => {
  const signal = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
  const answers = await Promise.allSettled(
    RESOLVERS.map(async (resolver) => {
      const [a, aaaa] = await Promise.all([
        dohRecords(resolver, host, "A", signal),
        dohRecords(resolver, host, "AAAA", signal),
      ]);
      return { a, aaaa };
    }),
  );
  const answered = answers.flatMap((answer) =>
    answer.status === "fulfilled" ? [answer.value] : [],
  );
  if (!answered.length) throw new Error("no resolver answered");
  return {
    a: [...new Set(answered.flatMap((records) => records.a))],
    aaaa: [...new Set(answered.flatMap((records) => records.aaaa))],
  };
};
