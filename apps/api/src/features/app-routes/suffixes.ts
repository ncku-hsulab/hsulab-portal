import type { Config } from "../../lib/config.ts";
import { CUSTOM_HOST } from "./gateway-config.ts";

export type Ingress = "INTERNAL" | "WAN";

/**
 * Public (WAN) and internal routes live under different wildcard names, so one DNS wildcard
 * each can point at the right entrance: `*.apps.hsulab.net` at the public address and
 * `*.int.hsulab.net` at the LAN/VPN ingress. Without an internal suffix both share one.
 *
 * `custom`: exact host names the operator allows instead of `<label>.<suffix>`
 * (`APP_ROUTE_CUSTOM_HOSTS`, e.g. `docs.hsulab.net`). Only administrators may give a route one,
 * and each serves one route at most.
 */
export type RouteSuffixes = { wan: string; internal: string; custom?: readonly string[] };

export function routeSuffixes(
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX"> &
    Partial<Pick<Config, "APP_ROUTE_CUSTOM_HOSTS">>,
): RouteSuffixes | null {
  const wan = config.APP_ROUTE_SUFFIX;
  if (!wan) return null;
  return {
    wan,
    internal: config.APP_ROUTE_INTERNAL_SUFFIX ?? wan,
    custom: config.APP_ROUTE_CUSTOM_HOSTS ?? [],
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

/**
 * Why a host cannot be on the custom-host list, or null. A custom host never falls under a
 * route suffix (that name belongs to `<label>.<suffix>` routes and their wildcard certificate)
 * and is never one of Portal's own hosts.
 */
export function customHostProblem(
  host: string,
  context: { suffixes: readonly string[]; reserved: readonly string[] },
): "invalid" | "under_suffix" | "reserved" | null {
  if (!CUSTOM_HOST.test(host)) return "invalid";
  if (context.suffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`)))
    return "under_suffix";
  if (context.reserved.includes(host)) return "reserved";
  return null;
}
