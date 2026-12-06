import { UserRound, UsersRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";

import { RowButton, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { bytesText } from "@/features/operations/status/model";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { listLocalAccounts } from "../api/client";
import type { LocalAccount } from "../api/types";
import { removalFailure, removalPreparer, runRemoval } from "../deletion/account-removal";
import { useConnect, useConnectRefresh } from "../lib/query";
import { absoluteTime } from "../signing/describe";
import { SigningSheet } from "../signing/signing-sheet";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import { PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { ValueText } from "@ncku-hsulab/ui/value-text";

/** 本機帳號 (proposal §2.6): accounts hsulabd created in shared-server mode, and undoing them. */
export function AccountsPage({ machine, role }: MachineProps) {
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
      <MachineHeader title="本機帳號" />
      {!linux ? (
        <Section label="本機帳號">
          <ValueRow icon={UsersRound} label="共用伺服器" value="只支援 Linux" tone="muted" />
        </Section>
      ) : (
        <>
          {shared && (
            <Section label="共用伺服器">
              {role.manage ? (
                <ToggleRow
                  icon={UsersRound}
                  label="共用伺服器模式"
                  info={`連線的人沒有帳號時，經本人確認後由 hsulabd 建立一個${shared.groups.length ? `（群組 ${shared.groups.join("、")}）` : ""}。開啟需要簽署，關閉立即生效。`}
                  detail={
                    !sharedOn && !role.sign
                      ? "只有擁有者或簽署者可以開啟"
                      : sharedOn
                        ? "沒有帳號的人連線時，可以建立自己的帳號"
                        : "只能用機器上已有的帳號"
                  }
                  checked={sharedOn}
                  busy={reducer.busy("disable_shared_server")}
                  disabled={!sharedOn && !role.sign}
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
                <ValueRow
                  icon={UsersRound}
                  label="共用伺服器模式"
                  value={sharedOn ? "已開啟" : "未開啟"}
                />
              )}
            </Section>
          )}
          <PageState
            status={accounts.status}
            message={accounts.status === "error" ? accounts.message : undefined}
            onRetry={reload}
            skeleton={<ListSkeleton shape={{ leading: "icon", detail: true }} caption rows={2} />}
          >
            {accounts.status === "ready" && (
              <Section caption="由 HsuLab 建立的帳號">
                {accounts.value.length === 0 ? (
                  <ValueRow label="還沒有帳號" disabled />
                ) : (
                  accounts.value.map((account) => (
                    <ValueRow
                      key={account.username}
                      icon={UserRound}
                      label={
                        <ValueText truncate="middle" mono>
                          {account.username}
                        </ValueText>
                      }
                      detail={[
                        account.createdFor && `為 ${account.createdFor} 建立`,
                        formatShortDate(account.createdAt),
                        account.homeBytes !== null && bytesText(account.homeBytes),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      trailing={
                        role.sign ? (
                          <RowButton
                            destructive
                            label={`刪除 ${account.username}`}
                            onClick={() => setRemoving(account)}
                          >
                            刪除
                          </RowButton>
                        ) : undefined
                      }
                    />
                  ))
                )}
              </Section>
            )}
          </PageState>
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
          kept={["對方的入口帳號，與其他機器上的帳號"]}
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
