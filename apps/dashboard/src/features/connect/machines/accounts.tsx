import { Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@/components/deletion-review";
import { DataState } from "@/components/page-layout";
import { Group, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { bytesText } from "@/features/operations/status/model";
import { formatShortDate } from "@/lib/format-date";
import { listLocalAccounts } from "../api/client";
import type { LocalAccount } from "../api/types";
import { removalFailure, removalPreparer, runRemoval } from "../deletion/account-removal";
import { useConnect, useConnectRefresh } from "../lib/query";
import { Quiet } from "../lib/ui";
import { absoluteTime } from "../signing/describe";
import { SigningSheet } from "../signing/signing-sheet";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";

/** 本機帳號 (proposal §2.6): accounts hsulabd created in shared-server mode, and undoing them. */
export function AccountsPage({ machine, role, nav }: MachineProps) {
  const linux = (machine.os ?? "").toLowerCase().match(/linux|ubuntu|debian|fedora|rocky|arch/);
  const [accounts, reload] = useConnect(
    ["local-accounts", machine.id],
    (signal) => listLocalAccounts(machine.id, signal),
    { enabled: Boolean(linux) },
  );
  const [removing, setRemoving] = useState<LocalAccount | null>(null);
  const [signing, setSigning] = useState<LocalAccount | null>(null);
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const refresh = useConnectRefresh();
  const shared = machine.policy?.ssh.sharedServer;
  const sharedOn = effectivePolicy(machine).sharedServer;

  return (
    <>
      <MachineHeader machine={machine} nav={nav} title="本機帳號" />
      {!linux ? (
        <Quiet title="只有 Linux 支援共用伺服器模式" />
      ) : (
        <>
          {shared && (
            <Group title="共用伺服器">
              <div className="-mx-4 sm:mx-0">
                {role.manage ? (
                  <SwitchRow
                    id="shared-server"
                    title="共用伺服器模式"
                    hint={
                      sharedOn
                        ? `連線的人沒有帳號時，經他本人確認後建立一個${shared.groups.length ? `（群組 ${shared.groups.join("、")}）` : ""}。關閉立即生效。`
                        : role.sign
                          ? "開啟後，連線的人沒有帳號時可以建立一個；需要簽署。"
                          : "未開啟。只有擁有者或簽署者可以開啟。"
                    }
                    checked={sharedOn}
                    disabled={reducer.busy("disable_shared_server") || (!sharedOn && !role.sign)}
                    onChange={(value) =>
                      value
                        ? signer.sign("開啟共用伺服器模式", {
                            kind: "set-shared-server",
                            enabled: true,
                            groups: shared.groups,
                          })
                        : void reducer.reduce("disable_shared_server", "共用伺服器模式已關閉")
                    }
                  />
                ) : (
                  <p className="px-4 py-3 text-[14px]">
                    共用伺服器模式{sharedOn ? "已開啟" : "未開啟"}
                  </p>
                )}
              </div>
            </Group>
          )}
          <Group title="hsulabd 建立的帳號">
            {accounts.status !== "ready" ? (
              <DataState
                status={accounts.status}
                message={accounts.status === "error" ? accounts.message : undefined}
                onRetry={reload}
                rows={2}
              />
            ) : accounts.value.length === 0 ? (
              <Quiet title="hsulabd 還沒有建立任何帳號" />
            ) : (
              <ul className="-mx-4 divide-y divide-border sm:mx-0">
                {accounts.value.map((account) => (
                  <li
                    key={account.username}
                    className="flex items-center gap-3 px-4 py-3.5 sm:px-1"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-[15px]">{account.username}</p>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {[
                          account.createdFor && `為 ${account.createdFor} 建立`,
                          formatShortDate(account.createdAt),
                          account.homeBytes !== null && `家目錄 ${bytesText(account.homeBytes)}`,
                          account.groups.length && `群組 ${account.groups.join("、")}`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    {role.sign && (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="rounded-full text-muted-foreground hover:text-destructive"
                        aria-label={`刪除 ${account.username}`}
                        onClick={() => setRemoving(account)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Group>
        </>
      )}
      {removing && (
        <DeletionReview
          open
          onOpenChange={(open) => !open && setRemoving(null)}
          title={`刪除帳號 ${removing.username}？`}
          removed={[
            `帳號 ${removing.username}`,
            `家目錄 /home/${removing.username}${removing.homeBytes !== null ? `（${bytesText(removing.homeBytes)}）` : ""}`,
            ...(removing.groups.length ? [`群組 ${removing.groups.join("、")} 的成員資格`] : []),
          ]}
          kept={["他的入口帳號與其他機器"]}
          hold={false}
          confirmLabel="繼續並簽署"
          onDelete={async () => {
            // Data is destroyed, so the last step is a signature (§1), not the hold.
            setSigning(removing);
            return true;
          }}
        />
      )}
      <SigningSheet
        open={signing !== null}
        onOpenChange={(open) => !open && setSigning(null)}
        title={signing ? `刪除 ${signing.username}` : ""}
        machine={machine.name}
        signLabel="簽署並刪除"
        link="刪除帳號"
        hero={{
          from: { kind: "machine", label: machine.name },
          to: { kind: "account", label: signing?.username ?? "" },
        }}
        prepare={() =>
          removalPreparer(machine, [signing!.username], (usernames) => ({
            sentence: [
              { text: `刪除 ${machine.name} 上的帳號 ` },
              { text: usernames.join("、"), strong: true },
              { text: " 與家目錄。" },
            ],
            rows: [
              { label: "帳號", value: usernames.join("、") },
              { label: "有效", value: "24 小時內，只能用一次" },
            ],
            also: [],
            risks: ["刪除後無法復原：家目錄裡的檔案會一起刪除。"],
            from: 0,
            to: 0,
          }))
        }
        submit={async (envelope) => {
          const outcome = await runRemoval(machine.id, envelope);
          const name = signing?.username ?? "帳號";
          if (outcome.state === "done") toast.success(`已刪除 ${name}`);
          else if (outcome.state === "queued")
            toast.success(`已簽署 · ${machine.name} 上線後刪除 ${name}`, {
              description: `${absoluteTime(outcome.expiresAt)} 前沒有連線就取消。`,
            });
          else toast.error(removalFailure(outcome.code));
        }}
        onDone={() => void refresh()}
      />
      {signer.sheet}
    </>
  );
}
