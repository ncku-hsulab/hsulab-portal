import type { RowTone } from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { hasUpdate, isLiveGrant } from "../lib/format";
import type { MachinePage } from "../views";
import { effectivePolicy } from "./reductions";

/**
 * A tab's subtitle (2026-12-09): only when something is worth knowing, otherwise none. The split
 * view's list shows it on wide screens, the 管理 rows on phones. One source, so they never
 * disagree.
 */
export type PageSummary = { text: string; tone?: RowTone };

export function machineSummaries(
  machine: MachineDetail,
  viewerId: string,
): Partial<Record<MachinePage, PageSummary>> {
  const effective = effectivePolicy(machine);
  const count = effective.services.reduce((sum, service) => sum + service.routes.length, 0);
  const pending = machine.pendingRequestCount ?? 0;
  const people = new Set<string>();
  const roles = new Set<string>();
  const now = Date.now();
  for (const grant of machine.grants) {
    if (!isLiveGrant(grant, now)) continue;
    const { grantee } = grant;
    if (grantee.type === "role") roles.add(grantee.id);
    else if (grantee.id !== viewerId) people.add(grantee.id);
  }
  const audience = [people.size && `${people.size} 人`, roles.size && `${roles.size} 個角色`]
    .filter(Boolean)
    .join(" · ");
  return {
    ...(count ? { services: { text: `${count} 個網址` } } : {}),
    ssh: sshSummary(machine, effective),
    access: pending
      ? { text: `${pending} 個請求待核准`, tone: "warn" }
      : audience
        ? { text: audience }
        : undefined,
    ...(hasUpdate(machine) ? { settings: { text: "有新版 hsulabd", tone: "warn" as const } } : {}),
  };
}

/**
 * SSH and 終端機: only whether it is off. Missing local accounts are said on the SSH page itself,
 * not in the tab list (owner decision, 2026-12-09).
 */
function sshSummary(
  machine: MachineDetail,
  effective: ReturnType<typeof effectivePolicy>,
): PageSummary | undefined {
  if (!machine.policy) return undefined;
  return effective.sshEnabled ? undefined : { text: "已關閉" };
}
