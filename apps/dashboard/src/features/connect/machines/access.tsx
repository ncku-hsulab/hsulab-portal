import { History, Share2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { InitialAvatar } from "@/components/initial-avatar";
import { GroupAction, InsetGroup, Row, RowButton, ToggleRow } from "@/components/inset-group";
import { errorMessage } from "@/lib/errors";
import { listRequests, revokeGrant } from "../api/client";
import type { Grant } from "../api/types";
import { grantWords, grantWordsFor, inTime, left } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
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

  const history = { name: "machine", machine: machine.name, page: "history" } as const;
  return (
    <>
      <MachineHeader title="存取與分享" />
      {pending.length > 0 && (
        <InsetGroup caption="待核准">
          {pending.map((request) => {
            const view = { name: "request", id: request.id } as const;
            return (
              <Row
                key={request.id}
                leading={
                  <InitialAvatar
                    name={request.requesterName ?? "?"}
                    className="size-8 text-[13px]"
                  />
                }
                label={`${request.requesterName ?? "成員"} · ${grantWordsFor(request.permissions)}`}
                detail={`「${request.reason}」 · ${inTime(request.expiresAt)}過期`}
                href={nav.href(view)}
                onNavigate={() => nav.go(view)}
              />
            );
          })}
        </InsetGroup>
      )}

      <InsetGroup
        caption="分享對象"
        action={
          role.sign ? (
            <GroupAction icon={Share2} onClick={() => setSharing(true)}>
              分享
            </GroupAction>
          ) : undefined
        }
      >
        {grants.length === 0 ? (
          <Row label={role.sign ? "還沒有分享給任何人" : "沒有分享"} disabled />
        ) : (
          grants.map((grant) => {
            const name = grant.granteeName ?? personName(machine, grant.grantee);
            const waiting =
              machine.appliedPolicyVersion !== null &&
              grant.policyVersion > machine.appliedPolicyVersion;
            return (
              <Row
                key={grant.id}
                leading={<InitialAvatar name={name} className="size-8 text-[13px]" />}
                label={name}
                detail={[
                  grantWords(grant),
                  grant.expiresAt ? left(grant.expiresAt) : "永久",
                  grant.deviceLabel && `限 ${grant.deviceLabel}`,
                  waiting && (machine.online ? "等待機器確認" : "等待機器上線"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                trailing={
                  role.manage ? (
                    <RowButton
                      destructive
                      label={`結束 ${name} 的存取`}
                      onClick={() => setEnding(grant)}
                    >
                      結束
                    </RowButton>
                  ) : undefined
                }
              />
            );
          })
        )}
      </InsetGroup>

      {admins && (
        <InsetGroup
          caption="管理員"
          info="管理員看得到這台機器的資訊；能不能開轉發或 SSH 由這裡決定。開啟需要簽署，關閉立即生效。"
        >
          {role.manage ? (
            <ToggleRow
              icon={ShieldCheck}
              label="允許管理員連線"
              detail={
                !effective.adminsTunnel && !role.sign ? "只有擁有者或簽署者可以開啟" : undefined
              }
              checked={effective.adminsTunnel}
              busy={reducer.busy("disable_admins")}
              disabled={!effective.adminsTunnel && !role.sign}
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
            <Row
              icon={ShieldCheck}
              label="管理員連線"
              value={effective.adminsTunnel ? "允許" : "不允許"}
            />
          )}
        </InsetGroup>
      )}

      {machine.policy && (
        <InsetGroup caption="簽署者" info="只有簽署者能擴大這台機器的存取。">
          {machine.kind === "PERSONAL" ? (
            <Row
              leading={
                <InitialAvatar
                  name={
                    machine.mine
                      ? "你"
                      : machine.policy.signers[0]?.name || machine.ownerName || "?"
                  }
                  className="size-8 text-[13px]"
                />
              }
              label={
                machine.mine
                  ? "你"
                  : machine.policy.signers[0]?.name || machine.ownerName || "擁有者"
              }
              value={machine.mine ? "Passkey 與電腦" : undefined}
              href={machine.mine ? "/security/passkeys" : undefined}
            />
          ) : (
            machine.policy.signers.map((signerRef) => (
              <Row
                key={signerRef.userId}
                leading={
                  <InitialAvatar name={signerRef.name || "?"} className="size-8 text-[13px]" />
                }
                label={signerRef.name || `成員 ${signerRef.userId.slice(0, 8)}`}
              />
            ))
          )}
        </InsetGroup>
      )}

      <InsetGroup label="紀錄">
        <Row
          icon={History}
          label="簽署紀錄"
          value={`v${machine.policyVersion}`}
          href={nav.href(history)}
          onNavigate={() => nav.go(history)}
        />
      </InsetGroup>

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
