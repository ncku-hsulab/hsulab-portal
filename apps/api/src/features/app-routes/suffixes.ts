import type { Config } from "../../lib/config.ts";

export type Ingress = "INTERNAL" | "WAN";

/**
 * Public (WAN) and internal routes live under different wildcard names, so one DNS wildcard
 * each can point at the right entrance: `*.apps.hsulab.net` at the public address and
 * `*.int.hsulab.net` at the LAN/VPN ingress. Without an internal suffix both share one.
 */
export type RouteSuffixes = { wan: string; internal: string };

export function routeSuffixes(
  config: Pick<Config, "APP_ROUTE_SUFFIX" | "APP_ROUTE_INTERNAL_SUFFIX">,
): RouteSuffixes | null {
  const wan = config.APP_ROUTE_SUFFIX;
  if (!wan) return null;
  return { wan, internal: config.APP_ROUTE_INTERNAL_SUFFIX ?? wan };
}

export const suffixFor = (suffixes: RouteSuffixes, ingress: Ingress) =>
  ingress === "WAN" ? suffixes.wan : suffixes.internal;

export const routeHost = (suffixes: RouteSuffixes, label: string, ingress: Ingress) =>
  `${label}.${suffixFor(suffixes, ingress)}`;
