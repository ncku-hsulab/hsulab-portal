import type { RowTone } from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { hasUpdate } from "../lib/format";
import { hardwareSummary } from "../lib/hardware";
import type { MachinePage } from "../views";
import { effectivePolicy } from "./reductions";

/**
 * Each machine sub-page's state in a few words (2026-12-06): the second line in the split
 * view's list on wide screens, the value of the 管理 rows on phones. One source, so the two
 * never disagree and nothing on the page repeats them.
 */
export type PageSummary = { text: string; tone?: RowTone };

export function machineSummaries(
  machine: MachineDetail,
  manage: boolean,
): Partial<Record<MachinePage, PageSummary>> {
  const effective = effectivePolicy(machine);
  const services = effective.services.length;
  const pending = machine.pendingRequestCount ?? 0;
  const people = new Set(
    machine.grants
      .filter((grant) => !grant.revokedAt)
      .map((grant) => `${grant.grantee.type}:${grant.grantee.id}`),
  ).size;
  const hardware = hardwareSummary(machine.inventory);
  return {
    ...(hardware ? { hardware: { text: hardware } } : {}),
    services: {
      text: services ? `已公開 ${services} 個` : "還沒有公開服務",
    },
    access: pending
      ? { text: `${pending} 個請求待核准`, tone: "warn" }
      : { text: people ? `分享給 ${people} 個對象` : "只有你" },
    ssh: machine.policy
      ? {
          text: effective.sshEnabled
            ? effective.portalCert
              ? "已開啟 · HsuLab 帳號"
              : "已開啟"
            : "已關閉",
        }
      : { text: "連線方式" },
    ...(manage && effective.sharedServer ? { accounts: { text: "共用伺服器" } } : {}),
    settings: hasUpdate(machine)
      ? { text: `可更新到 ${machine.latestVersion}`, tone: "warn" }
      : { text: machine.autoUpdate === false ? "手動更新" : "自動更新" },
  };
}
