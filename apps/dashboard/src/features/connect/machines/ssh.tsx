import { Group, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { left } from "../lib/format";
import { sshAddress } from "../lib/format";
import { Terminal, code } from "../lib/ui";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, granteeAccount, useReductions } from "./reductions";

/** SSH (proposal §2.5): how to connect, and (owner) how logins work. */
export function SshPage({ machine, role, nav }: MachineProps) {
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
      <MachineHeader machine={machine} nav={nav} title="SSH" />
      <Group title="連線方式">
        <Terminal
          lines={["hsulab ssh setup", `ssh ${host}`]}
          copy={`hsulab ssh setup\nssh ${host}`}
        />
        <p className="mt-3 px-1 text-[13.5px] text-pretty text-muted-foreground">
          每台電腦執行一次 <code className={code}>hsulab ssh setup</code>，它把連線設定寫進
          ~/.ssh/config，重複執行不會改變；之後直接 <code className={code}>ssh {host}</code>。VS
          Code 用 Remote-SSH 連到 <code className={code}>{host}</code>
          {localWindows ? (
            <>
              ，並在這台 Windows 的 VS Code 設定把{" "}
              <code className={code}>remote.SSH.useLocalServer</code>
              {" 設為 false。"}
            </>
          ) : (
            "。"
          )}
        </p>
        {role.grantee && mine && (
          <p className="mt-2 px-1 text-[14px]">
            {mine.sshAccounts.length
              ? `你可以用 ${mine.sshAccounts.join("、")} 登入`
              : "用你在這台機器上的帳號登入"}
            {mine.expiresAt ? `，${left(mine.expiresAt)}。` : "。"}
          </p>
        )}
      </Group>

      {role.manage && ssh && (
        <>
          <Group title="SSH 服務">
            <div className="-mx-4 sm:mx-0">
              <SwitchRow
                id="ssh-enabled"
                title="允許透過 HsuLab Connect 使用 SSH"
                hint={
                  effective.sshEnabled
                    ? "關閉立即生效，不需要簽署；透過 Connect 的 SSH 連線會中斷。"
                    : role.sign
                      ? "開啟需要簽署。"
                      : "已關閉。只有擁有者或簽署者可以重新開啟。"
                }
                checked={effective.sshEnabled}
                disabled={reducer.busy("disable_ssh") || (!effective.sshEnabled && !role.sign)}
                onChange={(value) =>
                  value
                    ? signer.sign("開啟 SSH", { kind: "set-ssh", enabled: true })
                    : void reducer.reduce("disable_ssh", `${machine.name} 的 SSH 已關閉`)
                }
              />
            </div>
          </Group>
          <Group title="登入方式">
            <p className="mb-1 px-1 text-[14px]">你自己的金鑰與密碼一律可用。</p>
            <div className="-mx-4 sm:mx-0">
              {machine.portalCertSupported === false || remoteWindows ? (
                <p className="px-4 py-3 text-[13.5px] text-pretty text-muted-foreground">
                  Windows 的 OpenSSH 不支援入口憑證登入，可用金鑰或密碼。
                </p>
              ) : (
                <SwitchRow
                  id="ssh-portal-cert"
                  title="入口憑證登入"
                  hint={
                    effective.portalCert
                      ? "用入口帳號登入，憑證 8 小時有效並自動更新。關閉立即生效。"
                      : role.sign
                        ? "用入口帳號登入，憑證 8 小時有效並自動更新。開啟需要簽署。"
                        : "未開啟。只有擁有者或簽署者可以開啟。"
                  }
                  checked={effective.portalCert}
                  disabled={
                    reducer.busy("disable_portal_cert") || (!effective.portalCert && !role.sign)
                  }
                  onChange={(value) =>
                    value
                      ? signer.sign("開啟入口憑證登入", { kind: "set-portal-cert", enabled: true })
                      : void reducer.reduce("disable_portal_cert", "入口憑證登入已關閉")
                  }
                />
              )}
            </div>
          </Group>
          {effective.portalCert && (
            <Group title="帳號對應">
              {effective.accountMap.length === 0 ? (
                <p className="px-1 text-[13.5px] text-muted-foreground">
                  沒有額外對應：每個人用和入口帳號同名的本機帳號。
                </p>
              ) : (
                <ul className="-mx-4 divide-y divide-border sm:mx-0">
                  {effective.accountMap.flatMap((entry) =>
                    entry.accounts.map((account) => {
                      const target = granteeAccount(entry.grantee.id, account);
                      const who = personName(machine, entry.grantee);
                      return (
                        <li
                          key={`${entry.grantee.type}-${entry.grantee.id}-${account}`}
                          className="flex min-h-12 items-center gap-3 px-4 py-2 text-[14px] sm:px-1"
                        >
                          <span className="min-w-0 flex-1">{who}</span>
                          <span aria-hidden className="text-muted-foreground">
                            →
                          </span>
                          <span className={account === "root" ? "text-warning" : undefined}>
                            {account}
                          </span>
                          <Button
                            variant="ghost"
                            className="h-9 rounded-full px-3 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                            disabled={reducer.busy("remove_grantee_account", target)}
                            aria-label={`移除 ${who} 的 ${account} 對應`}
                            onClick={() =>
                              void reducer.reduce(
                                "remove_grantee_account",
                                `${who} 不能再用 ${account} 登入`,
                                target,
                              )
                            }
                          >
                            移除
                          </Button>
                        </li>
                      );
                    }),
                  )}
                </ul>
              )}
            </Group>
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
