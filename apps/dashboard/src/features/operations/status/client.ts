import { jsonBody, request } from "@/api/client";
import { parseAs, schemas, webUrl } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type Monitoring = components["schemas"]["ServiceMonitoring"];
export type ServiceSummary = components["schemas"]["ServiceSummary"];
export type ServiceDetail = components["schemas"]["ServiceDetail"];
export type ClusterDetail = components["schemas"]["ClusterDetail"];
export type IncidentLog = components["schemas"]["IncidentLog"];
export type Range = ServiceDetail["range"];
export const ranges = ["24h", "7d", "30d"] as const satisfies readonly Range[];

/** A service's address is opened from the status pages: web addresses only. */
const safeUrl = <T extends { url: string | null }>(service: T): T => ({
  ...service,
  url: service.url && webUrl(service.url),
});

export async function loadMonitoring(signal: AbortSignal): Promise<Monitoring> {
  const value = parseAs(schemas.ServiceMonitoring)(await request("/status/monitoring", { signal }));
  return value.configured ? { ...value, services: value.services.map(safeUrl) } : value;
}

export async function loadServiceDetail(
  id: string,
  range: Range,
  signal: AbortSignal,
): Promise<ServiceDetail> {
  return safeUrl(
    parseAs(schemas.ServiceDetail)(
      await request(`/status/monitoring/${encodeURIComponent(id)}?range=${range}`, { signal }),
    ),
  );
}

export async function loadIncidents(signal: AbortSignal): Promise<IncidentLog> {
  return parseAs(schemas.IncidentLog)(await request("/status/incidents", { signal }));
}

export async function loadCluster(signal: AbortSignal): Promise<ClusterDetail> {
  return parseAs(schemas.ClusterDetail)(await request("/admin/status/cluster", { signal }));
}

export async function loadNetwork(signal: AbortSignal) {
  return parseAs(schemas.NetworkStatus)(await request("/status/network", { signal }));
}
export async function loadWaf(signal: AbortSignal) {
  return parseAs(schemas.WafStatus)(await request("/admin/status/waf", { signal }));
}
export async function changeWaf(input: components["schemas"]["WafMode"]) {
  return parseAs(schemas.WafMode)(await request("/admin/status/waf", jsonBody("POST", input)));
}
export async function loadEvents(query: string, signal: AbortSignal) {
  return parseAs(schemas.WafEvents)(await request("/admin/status/waf/events?" + query, { signal }));
}

export type WafEdit = components["schemas"]["WafEdit"];
export async function loadPolicy(signal: AbortSignal) {
  return parseAs(schemas.WafPolicy)(await request("/admin/status/waf/policy", { signal }));
}
export async function editPolicy(input: WafEdit) {
  return parseAs(schemas.WafPolicy)(
    await request("/admin/status/waf/policy", jsonBody("POST", input)),
  );
}
