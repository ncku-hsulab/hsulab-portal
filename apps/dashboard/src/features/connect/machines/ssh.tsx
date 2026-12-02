import { BadgeCheck, Clock, SquareTerminal, UserRound } from "lucide-react";
import { InfoTip } from "@/components/info-tip";
import { InitialAvatar } from "@/components/initial-avatar";
import { Footnote, InsetGroup, Row, RowButton, ToggleRow } from "@/components/inset-group";
import { Group } from "@/components/settings-page";
import { left, sshAddress } from "../lib/format";
import { Terminal } from "../lib/ui";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, granteeAccount, useReductions } from "./reductions";

/** SSH (proposal §2.5): how to connect, and (owner) how logins work. */
export function SshPage({ machine, role }: MachineProps) {
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const effective = effectivePolicy(machine);
  const host = sshAddress(machine.name);
  const ssh = machine.policy?.ssh;
  const mine = machine.grants.find(
    (grant) => !grant.revokedAt && grant.permissions.includes("SSH"),
  );
  // The remote machine's OpenSSH decides certificate logins; this browser's computer decides
  // the VS Code setting, since Remote-SSH runs here.
  const remoteWindows = (machine.os ?? "").toLowerCase().includes("windows");
  const localWindows = browserOnWindows();
  return (
    <>
      <MachineHeader title="SSH" />
      <Group title="連線方式">
        <Terminal
          lines={["hsulab ssh setup", `ssh ${host}`]}
          copy={`hsulab ssh setup\nssh ${host}`}
        />
        <Footnote className="inline-flex items-center gap-1">
          每台電腦設定一次，之後直接 ssh。
          <InfoTip label="SSH 設定">
            hsulab ssh setup 把連線設定寫進 ~/.ssh/config，重複執行不會改變。VS Code 用 Remote-SSH
            連到 {host}
            {localWindows ? "，並把這台 Windows 的 remote.SSH.useLocalServer 設為 false。" : "。"}
          </InfoTip>
        </Footnote>
      </Group>
      {role.grantee && mine && (
        <InsetGroup label="我的存取">
          <Row
            icon={UserRound}
            label="登入帳號"
            value={mine.sshAccounts.length ? mine.sshAccounts.join("、") : "你在這台的帳號"}
          />
          {mine.expiresAt && <Row icon={Clock} label="到期" value={left(mine.expiresAt)} />}
        </InsetGroup>
      )}

      {role.manage && ssh && (
        <>
          <InsetGroup
            label="SSH 服務"
            info="開啟需要簽署；關閉立即生效，透過 Connect 的 SSH 連線會中斷。"
          >
            <ToggleRow
              icon={SquareTerminal}
              label="透過 Connect 使用 SSH"
              detail={
                !effective.sshEnabled && !role.sign ? "只有擁有者或簽署者可以開啟" : undefined
              }
              checked={effective.sshEnabled}
              busy={reducer.busy("disable_ssh")}
              disabled={!effective.sshEnabled && !role.sign}
              onChange={(value) =>
                value
                  ? signer.sign("開啟 SSH", { kind: "set-ssh", enabled: true })
                  : void reducer.reduce("disable_ssh", `${machine.name} 的 SSH 已關閉`)
              }
            />
          </InsetGroup>
          <InsetGroup
            caption="登入方式"
            info="入口憑證用入口帳號登入，8 小時有效並自動更新。開啟需要簽署，關閉立即生效。"
            footnote="你自己的金鑰與密碼一律可用。"
          >
            {machine.portalCertSupported === false || remoteWindows ? (
              <Row icon={BadgeCheck} label="入口憑證" value="Windows 不支援" tone="muted" />
            ) : (
              <ToggleRow
                icon={BadgeCheck}
                label="入口憑證登入"
                detail={
                  !effective.portalCert && !role.sign ? "只有擁有者或簽署者可以開啟" : undefined
                }
                checked={effective.portalCert}
                busy={reducer.busy("disable_portal_cert")}
                disabled={!effective.portalCert && !role.sign}
                onChange={(value) =>
                  value
                    ? signer.sign("開啟入口憑證登入", { kind: "set-portal-cert", enabled: true })
                    : void reducer.reduce("disable_portal_cert", "入口憑證登入已關閉")
                }
              />
            )}
          </InsetGroup>
          {effective.portalCert && (
            <InsetGroup caption="帳號對應" info="沒有對應的人，用和入口帳號同名的本機帳號。">
              {effective.accountMap.length === 0 ? (
                <Row label="同名帳號" disabled />
              ) : (
                effective.accountMap.flatMap((entry) =>
                  entry.accounts.map((account) => {
                    const target = granteeAccount(entry.grantee.id, account);
                    const who = personName(machine, entry.grantee);
                    return (
                      <Row
                        key={`${entry.grantee.type}-${entry.grantee.id}-${account}`}
                        leading={<InitialAvatar name={who} className="size-8 text-[13px]" />}
                        label={who}
                        value={`→ ${account}`}
                        tone={account === "root" ? "warn" : "default"}
                        trailing={
                          <RowButton
                            destructive
                            busy={reducer.busy("remove_grantee_account", target)}
                            label={`移除 ${who} 的 ${account} 對應`}
                            onClick={() =>
                              void reducer.reduce(
                                "remove_grantee_account",
                                `${who} 不能再用 ${account} 登入`,
                                target,
                              )
                            }
                          >
                            移除
                          </RowButton>
                        }
                      />
                    );
                  }),
                )
              )}
            </InsetGroup>
          )}
        </>
      )}
      {signer.sheet}
    </>
  );
}

/** Whether this browser runs on Windows (where VS Code Remote-SSH needs useLocalServer off). */
function browserOnWindows(): boolean {
  if (typeof navigator === "undefined") return false;
  const hinted = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
    ?.platform;
  return /windows|win32|win64/i.test(hinted || navigator.platform || navigator.userAgent);
}
