import { History } from "lucide-react";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { listPolicyVersions } from "../api/client";
import type { PolicyVersion } from "../api/types";
import { useConnect } from "../lib/query";
import { headHashWords } from "../signing/fingerprint";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";

/** Who signed a version, or 「本機重設」 for one the machine key signed (I4 reset-lock). */
export function signedBy(version: PolicyVersion): string {
  if (version.source === "local_reset") return "本機重設";
  const who = version.signerName ?? "簽署者";
  return version.signerDevice ? `${who} 用 ${version.signerDevice} 簽署` : `${who} 簽署`;
}

/**
 * 簽署紀錄: every signed policy version, who signed it with which device, and what changed.
 * No restore button: restoring would mean signing an older state again (proposal §2.4).
 */
export function HistoryPage({ machine }: MachineProps) {
  const [versions, reload] = useConnect(["versions", machine.id], (signal) =>
    listPolicyVersions(machine.id, signal),
  );
  return (
    <>
      <MachineHeader
        title="簽署紀錄"
        info={
          versions.status === "ready" &&
          versions.value.some((version) => version.source === "local_reset")
            ? "每一版簽署過的設定。要回到舊版，就再簽署一次。「本機重設」：在機器上執行 hsulab connect machine reset-lock，由機器金鑰簽署。"
            : "每一版簽署過的設定。要回到舊版，就再簽署一次。"
        }
      />
      <PageState
        status={versions.status}
        message={versions.status === "error" ? versions.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton shape={{ leading: "none", detail: true, value: true }} rows={3} />}
      >
        {versions.status === "ready" &&
          (versions.value.length === 0 ? (
            <EmptyState icon={<History />} title="還沒有簽署紀錄" />
          ) : (
            <Section label="簽署紀錄">
              {versions.value.map((version) => (
                <ValueRow
                  key={version.version}
                  label={
                    version.summary ??
                    (version.source === "local_reset" ? "簽署者換成新的鏈" : "設定")
                  }
                  detail={
                    <>
                      <span
                        className={version.source === "local_reset" ? "text-warning" : undefined}
                      >
                        {signedBy(version)}
                      </span>
                      {" · "}
                      {formatShortDate(version.signedAt)}
                      {" · "}
                      <span className="font-mono">{headHashWords(version.headHash).join(" ")}</span>
                    </>
                  }
                  value={<span className="tabular-nums">v{version.version}</span>}
                />
              ))}
            </Section>
          ))}
      </PageState>
    </>
  );
}
