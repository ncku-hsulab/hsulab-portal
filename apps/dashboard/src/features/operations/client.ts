import { request } from "@/api/client";
import { record, text, flag, items, choice } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export async function loadInfrastructure(
  signal: AbortSignal,
): Promise<components["schemas"]["Infrastructure"]> {
  const value = record(await request("/admin/infra", { signal }));
  if (value.ingress !== "Cloudflare Tunnel → Traefik") throw new Error("入口設定無法讀取。");
  return {
    portalOrigin: text(value.portalOrigin),
    websiteOrigin: text(value.websiteOrigin),
    tunnelName: text(value.tunnelName),
    ingress: value.ingress,
    proxyRestricted: flag(value.proxyRestricted),
  };
}

export async function loadServiceStatus(
  signal: AbortSignal,
): Promise<components["schemas"]["ServiceStatus"]> {
  const value = record(await request("/admin/status", { signal }));
  return {
    checkedAt: text(value.checkedAt),
    services: items(value.services, (item) => {
      const service = record(item);
      return {
        key: text(service.key),
        label: text(service.label),
        status: choice(service.status, ["operational", "unavailable", "disabled"]),
      };
    }),
  };
}
