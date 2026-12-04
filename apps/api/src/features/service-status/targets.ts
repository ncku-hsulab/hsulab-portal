import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { latestPublished } from "../app-routes/store.ts";

/**
 * What Prometheus probes: Portal's own core services plus every enabled route in the last
 * published gateway configuration. Ids are stable (route ids, fixed core keys) so history
 * survives renames; labels carry no secrets, upstream addresses or access settings.
 */
export type ProbeTarget = {
  id: string;
  name: string;
  kind: "core" | "route";
  category: string | null;
  url: string;
  /** Routes only: whether the hostname is on the public or the LAN/VPN entrance. */
  ingress: "wan" | "internal" | null;
  /**
   * Where the status page lists it: the lab's services, the infrastructure under them, or an
   * app a member made for themselves (owned by someone who is not an administrator).
   */
  group: ProbeGroup;
};

export type ProbeGroup = "lab" | "infrastructure" | "member";

/** The category that marks infrastructure, for core services and routes alike. */
export const INFRASTRUCTURE = "基礎建設";

/** The Prometheus scrape job that runs the blackbox probes. */
export const PROBE_JOB = "hsulab-probes";

export const PROBE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** Prometheus http_sd: one target group per URL, string labels only. */
export type HttpSdGroup = { targets: [string]; labels: Record<string, string> };

export function coreTargets(
  config: Pick<Config, "PUBLIC_ORIGIN" | "PROBE_WEBSITE_URL" | "NAS_DSM_URL" | "MAIL_WORKER_URL">,
): ProbeTarget[] {
  const core = (id: string, name: string, url: string, category = "核心服務"): ProbeTarget => ({
    id,
    name,
    kind: "core",
    category,
    url,
    ingress: null,
    group: category === INFRASTRUCTURE ? "infrastructure" : "lab",
  });
  const targets = [
    core("portal", "Portal", new URL("/", config.PUBLIC_ORIGIN).href),
    core("website", "實驗室網站", config.PROBE_WEBSITE_URL),
    core("nas", "NAS", config.NAS_DSM_URL, INFRASTRUCTURE),
  ];
  // Only the Worker's health path: the /send URL itself would need the sending token.
  if (config.MAIL_WORKER_URL)
    targets.push(core("mail", "郵件發送", new URL("/health", config.MAIL_WORKER_URL).href));
  return targets;
}

/** Core services, then the published, enabled routes by name; never draft or disabled routes. */
export async function probeTargets(
  db: Db,
  config: Parameters<typeof coreTargets>[0],
): Promise<ProbeTarget[]> {
  const published = await latestPublished(db);
  const routes = (published?.config.routes ?? []).filter((route) => route.enabled);
  const records = routes.length
    ? await db.appRoute.findMany({
        where: { id: { in: routes.map((route) => route.id) } },
        select: {
          id: true,
          application: {
            select: {
              name: true,
              category: true,
              owner: { select: { roles: { select: { role: { select: { key: true } } } } } },
            },
          },
        },
      })
    : [];
  const names = new Map(records.map((record) => [record.id, record.application]));
  const routeTargets = routes.map((route): ProbeTarget => {
    const app = names.get(route.id);
    return {
      id: `route-${route.id}`,
      // A route deleted after the last publication is still served; its host names it.
      name: app?.name ?? route.host,
      kind: "route",
      category: app?.category || null,
      url: `https://${route.host}/`,
      ingress: route.ingress === "WAN" ? "wan" : "internal",
      group: routeGroup(app),
    };
  });
  routeTargets.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
  return [...coreTargets(config), ...routeTargets];
}

/** A route's group: infrastructure by category, a member's own app by its owner, else the lab's. */
export function routeGroup(
  app: { category: string; owner: { roles: { role: { key: string } }[] } | null } | undefined,
): ProbeGroup {
  if (app?.category === INFRASTRUCTURE) return "infrastructure";
  const owner = app?.owner;
  if (owner && !owner.roles.some(({ role }) => role.key === "admin")) return "member";
  return "lab";
}

export function toHttpSd(targets: readonly ProbeTarget[]): HttpSdGroup[] {
  return targets.map((target) => ({
    targets: [target.url],
    labels: {
      id: target.id,
      name: target.name,
      kind: target.kind,
      ...(target.category ? { category: target.category } : {}),
      ...(target.ingress ? { ingress: target.ingress } : {}),
    },
  }));
}
