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

/** The name a route's label sits under: `<suffix>`, `<infra>` or `<namespace>.<suffix>`. */
export function zoneParent(
  suffixes: RouteSuffixes,
  route: Pick<RouteAddress, "ingress" | "zone" | "namespace">,
): string {
  if (route.zone === "INFRA" && suffixes.infra) return suffixes.infra;
  const suffix = suffixFor(suffixes, route.ingress);
  return route.zone === "MEMBER" && route.namespace ? `${route.namespace}.${suffix}` : suffix;
}

/** Where a route is served: its custom host when it has one, else `<label>.<zoneParent>`. */
export const routeHost = (suffixes: RouteSuffixes, route: RouteAddress) =>
  route.customHost ?? `${route.hostnameLabel}.${zoneParent(suffixes, route)}`;

/** The Portal app slug of a route: unique across zones and namespaces. */
export const routeSlug = (route: Pick<RouteAddress, "hostnameLabel" | "zone" | "namespace">) =>
  route.zone === "INFRA"
    ? `route-infra-${route.hostnameLabel}`
    : route.zone === "MEMBER" && route.namespace
      ? `route-${route.namespace}-${route.hostnameLabel}`
      : `route-${route.hostnameLabel}`;
