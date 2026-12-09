import type { RowTone } from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { hasUpdate } from "../lib/format";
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
  const published = effective.services.length;
  const pending = machine.pendingRequestCount ?? 0;
  // Anyone besides the viewer with a live grant.
  const others = new Set(
    machine.grants
      .filter(
        (grant) =>
          !grant.revokedAt && !(grant.grantee.type === "user" && grant.grantee.id === viewerId),
      )
      .map((grant) => `${grant.grantee.type}:${grant.grantee.id}`),
  ).size;
  return {
    ...(published ? { services: { text: `${published} 個公開中` } } : {}),
    ssh: sshSummary(machine, effective),
    access: pending
      ? { text: `${pending} 個請求待核准`, tone: "warn" }
      : others
        ? { text: `${others} 人` }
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
