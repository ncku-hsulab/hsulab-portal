import { InfoTip } from "@/components/info-tip";
import { DataState } from "@/components/page-layout";
import { SubHeader } from "@/components/settings-page";
import { formatShortDate } from "@/lib/format-date";
import { listPolicyVersions } from "../api/client";
import type { PolicyVersion } from "../api/types";
import { useConnect } from "../lib/query";
import { Quiet } from "../lib/ui";
import { headHashWords } from "../signing/fingerprint";
import type { MachineProps } from "./machine-screen";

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
export function HistoryPage({ machine, nav }: MachineProps) {
  const [versions, reload] = useConnect(["versions", machine.id], (signal) =>
    listPolicyVersions(machine.id, signal),
  );
  return (
    <>
      <SubHeader
        title="簽署紀錄"
        description={`${machine.name} 每一版簽署過的設定。`}
        back="存取與分享"
        onBack={() => nav.back({ name: "machine", machine: machine.name, page: "access" })}
      />
      {versions.status !== "ready" ? (
        <DataState
          status={versions.status}
          message={versions.status === "error" ? versions.message : undefined}
          onRetry={reload}
        />
      ) : versions.value.length === 0 ? (
        <Quiet title="還沒有簽署紀錄" />
      ) : (
        <ol className="-mx-4 divide-y divide-border sm:mx-0">
          {versions.value.map((version) => (
            <li key={version.version} className="grid gap-1 px-4 py-3.5 sm:px-1">
              <p className="text-[15px]">
                <span className="mr-2 font-medium tabular-nums">v{version.version}</span>
                {version.summary ?? (version.source === "local_reset" ? "簽署者換成新的鏈" : "")}
              </p>
              <p className="flex flex-wrap items-center gap-x-1 text-[13px] text-muted-foreground">
                <span className={version.source === "local_reset" ? "text-warning" : undefined}>
                  {signedBy(version)}
                </span>
                {version.source === "local_reset" && (
                  <InfoTip label="本機重設">
                    在機器上以 root 執行 sudo hsulab machine
                    reset-lock，由機器金鑰簽署。只有能登入這台機器的人做得到。
                  </InfoTip>
                )}
                <span>· {formatShortDate(version.signedAt)}</span>
                <span className="ml-1 font-mono">{headHashWords(version.headHash).join(" ")}</span>
              </p>
            </li>
          ))}
        </ol>
      )}
    </>
  );
}
