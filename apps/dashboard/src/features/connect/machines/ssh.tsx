import { BadgeCheck, Clock, SquareTerminal, UserRound } from "lucide-react";
import { InitialAvatar } from "@/components/initial-avatar";
import { Section, RowButton, ToggleRow, ValueRow } from "@/components/list";
import { left, sshAddress } from "../lib/format";
import { Terminal } from "../lib/ui";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, granteeAccount, useReductions } from "./reductions";
import { DocLink } from "@/features/docs/doc-link";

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
      <Section
        caption="連線方式"
        info={
          <>
            hsulab ssh setup 把連線設定寫進 ~/.ssh/config，重複執行不會改變。VS Code 用 Remote-SSH
            連到 {host}
            {localWindows ? "，並把這台 Windows 的 remote.SSH.useLocalServer 設為 false。" : "。"}
          </>
        }
        footer="每台電腦設定一次，之後直接 ssh。"
      >
        <Terminal
          lines={["hsulab ssh setup", `ssh ${host}`]}
          copy={`hsulab ssh setup\nssh ${host}`}
        />
      </Section>
      {role.grantee && mine && (
        <Section label="我的存取">
          <ValueRow
            icon={UserRound}
            label="登入帳號"
            value={mine.sshAccounts.length ? mine.sshAccounts.join("、") : "你在這台的帳號"}
          />
          {mine.expiresAt && <ValueRow icon={Clock} label="到期" value={left(mine.expiresAt)} />}
        </Section>
      )}

      {role.manage && ssh && (
        <>
          {/* One row a beginner reads from its title and line; the how and why sit behind ⓘ
              (2026-12-06). */}
          <Section caption="SSH">
            <ToggleRow
              icon={SquareTerminal}
              label="允許用 SSH 連到這台機器"
              info={
                <>
                  SSH 經 HsuLab Connect 中繼加密轉送，機器不需公開
                  IP，也不開放連入的連接埠。開啟要用 Passkey 簽署，關閉立即生效並中斷進行中的連線。{" "}
                  <DocLink topic="connect-signing" section="mechanism" variant="info" />
                </>
              }
              detail={
                !effective.sshEnabled && !role.sign
                  ? "只有擁有者或簽署者可以開啟"
                  : effective.sshEnabled
                    ? "經由 HsuLab Connect，不需公開 IP"
                    : "沒有人能透過 Connect 連 SSH"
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
          </Section>
          <Section caption="登入方式" footer="你自己的金鑰和密碼照常可用。">
            {machine.portalCertSupported === false || remoteWindows ? (
              <ValueRow
                icon={BadgeCheck}
                label="用 HsuLab 帳號登入"
                value="Windows 不支援"
                tone="muted"
              />
            ) : (
              <ToggleRow
                icon={BadgeCheck}
                label="用 HsuLab 帳號登入"
                info="hsulab ssh 向入口取得 8 小時有效的 SSH 憑證並自動更新；這台機器信任入口簽發的憑證，所以不用密碼或金鑰。開啟要簽署，關閉立即生效。"
                detail={
                  !effective.portalCert && !role.sign
                    ? "只有擁有者或簽署者可以開啟"
                    : effective.portalCert
                      ? "有權限的人用 hsulab ssh 免密碼登入"
                      : "只能用各自的金鑰或密碼登入"
                }
                checked={effective.portalCert}
                busy={reducer.busy("disable_portal_cert")}
                disabled={!effective.portalCert && !role.sign}
                onChange={(value) =>
                  value
                    ? signer.sign("開啟 HsuLab 帳號登入", {
                        kind: "set-portal-cert",
                        enabled: true,
                      })
                    : void reducer.reduce("disable_portal_cert", "HsuLab 帳號登入已關閉")
                }
              />
            )}
          </Section>
          {effective.portalCert && (
            <Section caption="帳號對應" info="沒有對應的人，用和入口帳號同名的本機帳號。">
              {effective.accountMap.length === 0 ? (
                <ValueRow label="同名帳號" disabled />
              ) : (
                effective.accountMap.flatMap((entry) =>
                  entry.accounts.map((account) => {
                    const target = granteeAccount(entry.grantee.id, account);
                    const who = personName(machine, entry.grantee);
                    return (
                      <ValueRow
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
            </Section>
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
