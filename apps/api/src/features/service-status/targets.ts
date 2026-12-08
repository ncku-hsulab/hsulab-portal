import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { latestPublished } from "../app-routes/store.ts";
import {
  appSection,
  listOwner,
  ownerRoleView,
  ownerView,
  type AppSection,
} from "../directory/sections.ts";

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
  /** Where the status page lists it, by the same rule as every app list (`appSection`). */
  section: AppSection;
  /** 成員的應用 only: the member who runs it, shown on its row. */
  owner: string | null;
};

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
    section: "category",
    owner: null,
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
              owner: ownerView,
              ownerRole: ownerRoleView,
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
      ...placement(app),
    };
  });
  routeTargets.sort((a, b) => a.name.localeCompare(b.name, "zh-Hant"));
  return [...coreTargets(config), ...routeTargets];
}

/** A route's section, and its owner's name when it is listed under 成員的應用. */
function placement(
  app:
    | {
        category: string;
        owner: { id: string; displayName: string } | null;
        ownerRole: { id: string; key: string; label: string; team: boolean } | null;
      }
    | undefined,
): Pick<ProbeTarget, "section" | "owner"> {
  // A route deleted after the last publication has no app left: the lab's, 未分類.
  if (!app) return { section: "uncategorized", owner: null };
  const section = appSection(app);
  return { section, owner: section === "member" ? listOwner(app).name : null };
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
