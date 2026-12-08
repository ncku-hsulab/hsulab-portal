import type { RowTone } from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { hasUpdate } from "../lib/format";
import type { MachinePage } from "../views";
import { effectivePolicy } from "./reductions";
import { sshPeople } from "./ssh-people";

/**
 * A tab's subtitle (2026-12-09): only when something is worth knowing, otherwise none. The split
 * view's list shows it on wide screens, the 管理 rows on phones. One source, so they never
 * disagree.
 */
export type PageSummary = { text: string; tone?: RowTone };

export function machineSummaries(
  machine: MachineDetail,
  manage: boolean,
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
    ssh: sshSummary(machine, effective, manage),
    access: pending
      ? { text: `${pending} 個請求待核准`, tone: "warn" }
      : others
        ? { text: `${others} 人` }
        : undefined,
    ...(hasUpdate(machine) ? { settings: { text: "有新版 hsulabd", tone: "warn" as const } } : {}),
  };
}

/** SSH and 終端機: off, or a local account the people use is missing on the machine. */
function sshSummary(
  machine: MachineDetail,
  effective: ReturnType<typeof effectivePolicy>,
  manage: boolean,
): PageSummary | undefined {
  if (!machine.policy) return undefined;
  if (!effective.sshEnabled) return { text: "已關閉" };
  // Each person's login accounts that hsulabd reported missing (the people list, below).
  const missing = manage
    ? sshPeople(machine, effective).reduce((count, person) => count + person.missing.length, 0)
    : 0;
  return missing ? { text: `${missing} 個帳號找不到`, tone: "warn" } : undefined;
}
