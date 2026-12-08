import { request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type ActiveAlert = components["schemas"]["ActiveAlerts"]["items"][number];

/** Alert groups still firing (the latest transition is 「告警」, not 「已恢復」). Administrators only. */
export async function loadActiveAlerts(signal: AbortSignal): Promise<ActiveAlert[]> {
  return parseAs(schemas.ActiveAlerts)(await request("/admin/alerts/active", { signal })).items;
}
