import { History, Share2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { NavIconButton } from "@ncku-hsulab/ui/nav-actions";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import {
  NavigationRow,
  ProfileRow,
  RowButton,
  Section,
  ToggleRow,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";
import { listRequests, revokeGrant } from "../api/client";
import type { Grant } from "../api/types";
import { grantWords, grantWordsFor, inTime, left } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { Columns } from "../lib/ui";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import { ShareSheet } from "./share-sheet";
import { DocLink } from "@/features/docs/doc-link";

/** 分享 (proposal §2.4): who can do what here, until when, and who can sign. */
export function AccessPage({ machine, access, nav }: MachineProps) {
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
      <MachineHeader
        title="分享"
        actions={
          access.can("sign") ? (
            <NavIconButton
              icon={Share2}
              label="分享給…"
              tour="machine-share"
              onClick={() => setSharing(true)}
            />
          ) : undefined
        }
      />
      {pending.length > 0 && (
        <Section caption="待核准">
          {pending.map((request) => {
            const view = { name: "request", id: request.id } as const;
            return (
              <ProfileRow
                key={request.id}
                avatar={
                  <InitialAvatar
                    name={request.requesterName ?? "?"}
                    className="size-8 text-[13px]"
                  />
                }
                name={`${request.requesterName ?? "成員"} · ${grantWordsFor(request.permissions)}`}
                subtitle={`「${request.reason}」 · ${inTime(request.expiresAt)}過期`}
                href={nav.href(view)}
                onNavigate={() => nav.go(view)}
              />
            );
          })}
        </Section>
      )}

      <Section caption="分享對象">
        {grants.length === 0 ? (
          <ValueRow label={access.can("sign") ? "還沒有分享給任何人" : "沒有分享"} disabled />
        ) : (
          grants.map((grant) => {
            const name = grant.granteeName ?? personName(machine, grant.grantee);
            const waiting =
              machine.appliedPolicyVersion !== null &&
              grant.policyVersion > machine.appliedPolicyVersion;
            return (
              <ProfileRow
                key={grant.id}
                avatar={<InitialAvatar name={name} className="size-8 text-[13px]" />}
                name={name}
                subtitle={[
                  grantWords(grant),
                  grant.expiresAt ? left(grant.expiresAt) : "永久",
                  grant.deviceLabel && `限 ${grant.deviceLabel}`,
                  waiting && (machine.online ? "等待機器確認" : "等待機器上線"),
                ]
                  .filter(Boolean)
                  .join(" · ")}
                trailing={
                  access.can("reduce") ? (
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
      </Section>

      <Columns>
        {admins && (
          <Section
            caption="管理員"
            info="管理員一律看得到這台機器的狀態；這裡決定他們能否轉發連接埠或 SSH 連入。開啟需要簽署，關閉立即生效。"
          >
            {access.can("reduce") ? (
              <ToggleRow
                icon={ShieldCheck}
                label="允許管理員連線"
                detail={
                  !effective.adminsTunnel && !access.can("sign")
                    ? "只有擁有者或簽署者可以開啟"
                    : effective.adminsTunnel
                      ? "實驗室管理員可以連線協助"
                      : "管理員只看得到狀態"
                }
                checked={effective.adminsTunnel}
                busy={reducer.busy("disable_admins")}
                disabled={!effective.adminsTunnel && !access.can("sign")}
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
              <ValueRow
                icon={ShieldCheck}
                label="管理員連線"
                value={effective.adminsTunnel ? "允許" : "不允許"}
              />
            )}
          </Section>
        )}

        {machine.policy && (
          <Section
            caption="簽署者"
            info={
              <>
                這台機器只接受簽署者用 Passkey 簽署的變更，入口和 HsuLab Connect
                都無法自行擴大存取。縮小存取不需簽署，立即生效。{" "}
                <DocLink topic="connect-signing" section="mechanism" variant="info" />
              </>
            }
          >
            {machine.kind === "PERSONAL" ? (
              <ProfileRow
                avatar={
                  <InitialAvatar
                    name={
                      machine.mine
                        ? "你"
                        : machine.policy.signers[0]?.name || machine.ownerName || "?"
                    }
                    className="size-8 text-[13px]"
                  />
                }
                name={
                  machine.mine
                    ? "你"
                    : machine.policy.signers[0]?.name || machine.ownerName || "擁有者"
                }
                value={machine.mine ? "Passkey 與電腦" : undefined}
                href={machine.mine ? "/security/passkeys" : undefined}
              />
            ) : (
              machine.policy.signers.map((signerRef) => (
                <ProfileRow
                  key={signerRef.userId}
                  avatar={
                    <InitialAvatar name={signerRef.name || "?"} className="size-8 text-[13px]" />
                  }
                  name={signerRef.name || `成員 ${signerRef.userId.slice(0, 8)}`}
                />
              ))
            )}
          </Section>
        )}
      </Columns>

      <Section label="紀錄">
        <NavigationRow
          icon={History}
          title="簽署紀錄"
          value={`v${machine.policyVersion}`}
          href={nav.href(history)}
          onNavigate={() => nav.go(history)}
        />
      </Section>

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
