import type { Config } from "../../lib/config.ts";

export type Ingress = "INTERNAL" | "WAN";
export type Zone = "LAB" | "INFRA" | "MEMBER";

/**
 * Public (WAN) and internal routes live under different wildcard names, so one DNS wildcard
 * each can point at the right entrance: `*.apps.hsulab.net` at the public address and
 * `*.int.hsulab.net` at the LAN/VPN ingress. Without an internal suffix both share one.
 * A route may instead have a custom domain of its own (custom-hosts.ts).
 *
 * Zones (2026-12-08) split the names by who runs the service:
 * - LAB: `<label>.<suffix>`, the lab's official apps;
 * - INFRA: `<label>.<infra>` (`infra.hsulab.net`), infrastructure, administrators only, WAN;
 * - MEMBER: `<label>.<namespace>.<suffix>`, a person's own services under their username.
 * The DNS wildcards match the deeper member names too; certificates are one wildcard per
 * parent name (`*.<namespace>.<suffix>`, gateway-routing.ts).
 */
export type RouteSuffixes = { wan: string; internal: string; infra?: string | null };

export function routeSuffixes(
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX"> &
    Partial<Pick<Config, "APP_ROUTE_INFRA_SUFFIX">>,
): RouteSuffixes | null {
  const wan = config.APP_ROUTE_SUFFIX;
  if (!wan) return null;
  return {
    wan,
    internal: config.APP_ROUTE_INTERNAL_SUFFIX ?? wan,
    infra: config.APP_ROUTE_INFRA_SUFFIX ?? null,
  };
}

export const suffixFor = (suffixes: RouteSuffixes, ingress: Ingress) =>
  ingress === "WAN" ? suffixes.wan : suffixes.internal;

/** The columns that decide where a route is served. */
export type RouteAddress = {
  hostnameLabel: string;
  ingress: Ingress;
  customHost: string | null;
  zone: Zone;
  /** MEMBER: the owner's username; empty otherwise. */
  namespace: string;
};

/** A route input's address: an input without `customHost` has none, without a zone is LAB. */
export const inputAddress = (input: {
  hostnameLabel: string;
  ingress: Ingress;
  customHost?: string | null | undefined;
  zone?: Zone | undefined;
  namespace?: string | undefined;
}): RouteAddress => ({
  hostnameLabel: input.hostnameLabel,
  ingress: input.ingress,
  customHost: input.customHost ?? null,
  zone: input.zone ?? "LAB",
  namespace: input.namespace ?? "",
});

/**
 * The name a route's label sits under: `<suffix>`, `<namespace>.<suffix>` (MEMBER) or the INFRA
 * suffix. Null when the route has no name: an INFRA route while APP_ROUTE_INFRA_SUFFIX is unset.
 * INFRA never falls back to the LAB suffix (2026-12-08): it is left out of the gateway instead.
 */
export function zoneParent(
  suffixes: RouteSuffixes,
  route: Pick<RouteAddress, "ingress" | "zone" | "namespace">,
): string | null {
  if (route.zone === "INFRA") return suffixes.infra ?? null;
  const suffix = suffixFor(suffixes, route.ingress);
  return route.zone === "MEMBER" && route.namespace ? `${route.namespace}.${suffix}` : suffix;
}

/**
 * Where a route is served: its custom host when it has one, else `<label>.<zoneParent>`; null
 * when it has no address at all (an INFRA route with no INFRA suffix, custom host or not).
 */
export function routeAddress(suffixes: RouteSuffixes, route: RouteAddress): string | null {
  const parent = zoneParent(suffixes, route);
  if (parent === null) return null;
  return route.customHost ?? `${route.hostnameLabel}.${parent}`;
}

/**
 * The host as text for display and links: "" when the route has no address (see routeAddress,
 * which the gateway and the input checks use).
 */
export const routeHost = (suffixes: RouteSuffixes, route: RouteAddress): string =>
  routeAddress(suffixes, route) ?? "";

/**
 * The https URL of a route, or null when it has no address: a link is never built from an empty
 * host (`https:///`). Callers skip the link, or show that the domain is not set yet.
 */
export const routeUrl = (suffixes: RouteSuffixes, route: RouteAddress): string | null => {
  const host = routeAddress(suffixes, route);
  return host ? `https://${host}/` : null;
};

/**
 * The Portal app slug of a route. LAB keeps `route-<label>` (the official apps' slugs, unchanged).
 * Every other zone uses `route--<id>`: the first 12 hex digits of the route's id. A LAB label
 * never starts with `-`, so `route--…` cannot be a LAB slug; and the id, unlike a join of the
 * namespace and the label (both may contain `-`, so `a-b`+`c` and `a`+`b-c` would clash), is
 * unique and never changes with a rename. Slugs change only when a route changes zone.
 */
/**
 * A route's id slug: `route--` and the first 12 hex digits of its id. A LAB label never starts
 * with `-`, so no LAB slug (`route-<label>`) can equal it.
 */
export const routeIdSlug = (id: string): string => `route--${id.replace(/-/g, "").slice(0, 12)}`;

export const routeSlug = (route: { id: string; hostnameLabel: string; zone: Zone }): string =>
  route.zone === "LAB" ? `route-${route.hostnameLabel}` : routeIdSlug(route.id);
