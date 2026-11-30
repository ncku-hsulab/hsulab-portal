import { History, Share2, TriangleAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { InitialAvatar } from "@/components/initial-avatar";
import { Chip } from "@/components/resource-list";
import { Group, SwitchRow } from "@/components/settings-page";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/errors";
import { listRequests, revokeGrant } from "../api/client";
import type { Grant } from "../api/types";
import { inTime, left, permissionLabel } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { LinkRowItem, Quiet, Rows } from "../lib/ui";
import { connectPath } from "../views";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import { ShareSheet } from "./share-sheet";

/** 存取與分享 (proposal §2.4): who can do what here, until when, and who can sign. */
export function AccessPage({ machine, role, nav }: MachineProps) {
  const [sharing, setSharing] = useState(false);
  const [ending, setEnding] = useState<Grant | null>(null);
  const [busy, setBusy] = useState(false);
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const effective = effectivePolicy(machine);
  const refresh = useConnectRefresh();
  const [requests] = useConnect(["requests", "incoming"], (signal) =>
    listRequests("incoming", signal),
  );
  const pending =
    requests.status === "ready"
      ? requests.value.filter(
          (request) => request.machineId === machine.id && request.status === "PENDING",
        )
      : [];
  const grants = machine.grants.filter((grant) => !grant.revokedAt);
  const admins = machine.policy?.adminsAllowed;

  async function end() {
    if (!ending) return;
    setBusy(true);
    try {
      await revokeGrant(machine.id, ending.id);
      toast.success("已結束 · 1 秒內生效");
      void refresh();
      setEnding(null);
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法結束這項存取。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <MachineHeader
        machine={machine}
        nav={nav}
        title="存取與分享"
        actions={
          role.sign ? (
            <Button className="h-10 rounded-full" onClick={() => setSharing(true)}>
              <Share2 aria-hidden />
              分享
            </Button>
          ) : undefined
        }
      />
      {pending.length > 0 && (
        <Group title="待核准的請求">
          <Rows>
            {pending.map((request, index) => {
              const view = { name: "request", id: request.id } as const;
              return (
                <LinkRowItem
                  key={request.id}
                  index={index}
                  href={connectPath(view)}
                  onOpen={() => nav.go(view)}
                  icon={Share2}
                  title={`${request.requester?.name ?? "成員"} 要求 ${
                    request.permissions
                      .filter((value) => value !== "VIEW")
                      .map((value) => permissionLabel[value])
                      .join("、") || "查看"
                  }`}
                  meta={`「${request.reason}」 · ${inTime(request.expiresAt)}過期`}
                />
              );
            })}
          </Rows>
        </Group>
      )}

      <Group title="分享對象">
        {grants.length === 0 ? (
          <Quiet title="還沒有分享給任何人">
            {role.sign ? "按「分享」選擇對象、權限與期限。" : "擁有者或簽署者可以分享。"}
          </Quiet>
        ) : (
          <ul className="-mx-4 divide-y divide-border sm:mx-0">
            {grants.map((grant) => {
              const name = grant.granteeName ?? personName(machine, grant.grantee);
              return (
                <li key={grant.id} className="flex items-center gap-3.5 px-4 py-3.5 sm:px-1">
                  <InitialAvatar name={name} className="size-9" />
                  <div className="min-w-0 flex-1">
                    <p className="text-[15px] font-medium">{name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      {grant.permissions
                        .filter((value) => value !== "VIEW" || grant.permissions.length === 1)
                        .map((value) => (
                          <Chip
                            key={value}
                            label={
                              value === "SSH" && grant.sshAccounts.length
                                ? `SSH · ${grant.sshAccounts.join("、")}`
                                : permissionLabel[value]
                            }
                            tone={
                              value === "SSH" && grant.sshAccounts.includes("root")
                                ? "warn"
                                : "neutral"
                            }
                          />
                        ))}
                      {grant.expiresAt ? (
                        <span className="text-[13px] text-muted-foreground">
                          {left(grant.expiresAt)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-[13px] text-warning">
                          <TriangleAlert className="size-3.5" aria-hidden />
                          永久
                        </span>
                      )}
                      {grant.deviceLabel && (
                        <span className="text-[13px] text-muted-foreground">
                          限 {grant.deviceLabel}
                        </span>
                      )}
                      {machine.appliedPolicyVersion !== null &&
                        grant.policyVersion > machine.appliedPolicyVersion && (
                          <StatusText
                            label={machine.online ? "等待機器確認" : "等待機器上線"}
                            tone="pending"
                          />
                        )}
                    </div>
                  </div>
                  {role.manage && (
                    <Button
                      variant="ghost"
                      className="h-9 shrink-0 rounded-full px-3.5 text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                      onClick={() => setEnding(grant)}
                    >
                      結束
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Group>

      {admins && (
        <Group title="管理員">
          <div className="-mx-4 sm:mx-0">
            {role.manage ? (
              <SwitchRow
                id="admins-allowed"
                title="允許管理員連線"
                hint={
                  effective.adminsTunnel
                    ? "管理員可以開轉發或 SSH。關閉立即生效，不需要簽署。"
                    : role.sign
                      ? "管理員看得到這台機器的資訊，但預設不能開轉發或 SSH。開啟需要簽署。"
                      : "不允許。只有擁有者或簽署者可以開啟。"
                }
                checked={effective.adminsTunnel}
                disabled={reducer.busy("disable_admins") || (!effective.adminsTunnel && !role.sign)}
                onChange={(value) =>
                  value
                    ? signer.sign("允許管理員連線", {
                        kind: "set-admins",
                        tunnel: true,
                        sshAccounts: admins.sshAccounts,
                      })
                    : void reducer.reduce("disable_admins", "管理員不能再連線到 " + machine.name)
                }
              />
            ) : (
              <p className="px-4 py-3 text-[14px]">
                {effective.adminsTunnel
                  ? "管理員可以連線到這台機器。"
                  : "管理員不能連線到這台機器（擁有者決定）。"}
              </p>
            )}
          </div>
        </Group>
      )}

      {machine.policy && (
        <Group title="簽署者">
          {machine.kind === "PERSONAL" ? (
            <p className="px-1 text-[14px]">
              {machine.mine
                ? "你"
                : machine.policy.signers[0]?.name || machine.owner?.name || "擁有者"}
              {machine.mine && (
                <a
                  href="/security/signing"
                  className="ml-2 text-[13px] text-muted-foreground underline-offset-4 hover:underline"
                >
                  簽名裝置
                </a>
              )}
            </p>
          ) : (
            <ul className="grid gap-2 px-1">
              {machine.policy.signers.map((signerRef) => (
                <li key={signerRef.userId} className="flex items-center gap-3 text-[14px]">
                  <InitialAvatar name={signerRef.name || "?"} className="size-7 text-[12px]" />
                  {signerRef.name || `成員 ${signerRef.userId.slice(0, 8)}`}
                </li>
              ))}
            </ul>
          )}
        </Group>
      )}

      <Group>
        <DrillList
          items={[
            {
              href: connectPath({ name: "machine", machine: machine.name, page: "history" }),
              icon: History,
              title: "簽署紀錄",
              summary: `目前 v${machine.policyVersion}`,
            },
          ]}
          onOpen={() => nav.go({ name: "machine", machine: machine.name, page: "history" })}
        />
      </Group>

      <ShareSheet machine={machine} open={sharing} onOpenChange={setSharing} />
      <ConfirmDialog
        open={ending !== null}
        onOpenChange={(open) => !open && setEnding(null)}
        destructive
        busy={busy}
        title={
          ending ? `結束 ${ending.granteeName ?? personName(machine, ending.grantee)} 的存取？` : ""
        }
        description={`在 ${machine.name} 開著的連線（包括 SSH 與 VS Code）會立即中斷。`}
        confirmLabel="結束存取"
        onConfirm={() => void end()}
      />
      {signer.sheet}
    </>
  );
}
