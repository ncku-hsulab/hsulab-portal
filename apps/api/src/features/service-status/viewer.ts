import type { IncidentLog } from "./incidents.ts";
import type { ServiceSummary } from "./monitoring.ts";

/** Core services whose address is public anyway (the portal and the lab website). */
const PUBLIC_CORE = new Set(["portal", "website"]);

/** Shown instead of a hostname for a route whose app was deleted after the last publication. */
export const UNNAMED_SERVICE = "未命名服務";

function hostOf(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * What a member (not an administrator) may see of a probed service: its friendly name, state
 * and figures, but no address that is not public anyway. Internal (LAN/VPN) routes, the NAS
 * and the mail Worker lose their URL, and a route named only by its hostname becomes
 * 「未命名服務」. Administrators get the summary unchanged.
 */
export type Viewed<T extends ServiceSummary> = Omit<T, "url"> & { url: string | null };

export function forViewer<T extends ServiceSummary>(service: T, admin: boolean): Viewed<T> {
  if (admin) return service;
  const publicUrl =
    service.kind === "route" ? service.ingress === "wan" : PUBLIC_CORE.has(service.id);
  const host = hostOf(service.url);
  return {
    ...service,
    name: host && service.name === host ? UNNAMED_SERVICE : service.name,
    url: publicUrl ? service.url : null,
  };
}

/** The incident log with the same names a member sees in the service list. */
export function incidentsForViewer(
  log: IncidentLog,
  services: readonly ServiceSummary[],
  admin: boolean,
): IncidentLog {
  if (admin) return log;
  const names = new Map(services.map((service) => [service.id, forViewer(service, false).name]));
  return {
    ...log,
    incidents: log.incidents.map((incident) => ({
      ...incident,
      serviceName: names.get(incident.serviceId) ?? UNNAMED_SERVICE,
    })),
  };
}
