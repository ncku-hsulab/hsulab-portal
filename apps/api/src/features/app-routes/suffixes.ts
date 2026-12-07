import type { Config } from "../../lib/config.ts";

export type Ingress = "INTERNAL" | "WAN";

/**
 * Public (WAN) and internal routes live under different wildcard names, so one DNS wildcard
 * each can point at the right entrance: `*.apps.hsulab.net` at the public address and
 * `*.int.hsulab.net` at the LAN/VPN ingress. Without an internal suffix both share one.
 * A route may instead have a custom domain of its own (custom-hosts.ts).
 */
export type RouteSuffixes = { wan: string; internal: string };

export function routeSuffixes(
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX">,
): RouteSuffixes | null {
  const wan = config.APP_ROUTE_SUFFIX;
  if (!wan) return null;
  return {
    wan,
    internal: config.APP_ROUTE_INTERNAL_SUFFIX ?? wan,
  };
}

export const suffixFor = (suffixes: RouteSuffixes, ingress: Ingress) =>
  ingress === "WAN" ? suffixes.wan : suffixes.internal;

/** The columns that decide where a route is served. */
export type RouteAddress = { hostnameLabel: string; ingress: Ingress; customHost: string | null };

/** A route input's address: an input without `customHost` has none. */
export const inputAddress = (input: {
  hostnameLabel: string;
  ingress: Ingress;
  customHost?: string | null | undefined;
}): RouteAddress => ({
  hostnameLabel: input.hostnameLabel,
  ingress: input.ingress,
  customHost: input.customHost ?? null,
});

/** Where a route is served: its custom host when it has one, else `<label>.<suffix>`. */
export const routeHost = (suffixes: RouteSuffixes, route: RouteAddress) =>
  route.customHost ?? `${route.hostnameLabel}.${suffixFor(suffixes, route.ingress)}`;
