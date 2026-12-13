import { History, Share2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { MeshInfo } from "./mesh-info";
import { MeshEnrollment } from "./mesh-enrollment";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import {
  ActionRow,
  NavigationRow,
  ProfileRow,
  RowButton,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";
import { listRequests, revokeGrant } from "../api/client";
import type { Grant } from "../api/types";
import { grantWords, grantWordsFor, inTime, left, stopShareImpact } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { Columns } from "../lib/ui";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { adminState, adminSummary } from "./admins";
import { effectivePolicy } from "./reductions";
import { ShareSheet } from "./share-sheet";
import { DocLink } from "@/features/docs/doc-link";

/** 分享 (proposal §2.4): who can do what here, until when, and who can sign. */
export function AccessPage({ machine, access, nav, viewer }: MachineProps) {
  const [sharing, setSharing] = useState(false);
  const [ending, setEnding] = useState<Grant | null>(null);
  const [busy, setBusy] = useState(false);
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

  async function end() {
    if (!ending) return;
    setBusy(true);
    try {
      await revokeGrant(machine.id, ending.id);
      toast.success("已送出停止分享的要求");
      void refresh();
      setEnding(null);
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法停止分享。"));
    } finally {
      setBusy(false);
    }
  }

  const history = { name: "machine", machine: machine.name, page: "history" } as const;
  const adminsView = { name: "machine", machine: machine.name, page: "admins" } as const;
  return (
    <>
      <MachineHeader title="分享" />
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

      <MeshInfo key={machine.id} machineId={machine.id} nav={nav} hideAddress>
        {access.can("sign") && (
          <MeshEnrollment machine={machine} isAdmin={viewer.isAdmin} onSaved={refresh} />
        )}
      </MeshInfo>
      <Section
        caption="服務與 SSH"
        info="這裡可分享所有已設定的服務、SSH 或機器狀態。若只想開放部分連接埠，請使用上方的連接埠分享。"
      >
        {access.can("sign") && (
          <ActionRow
            icon={Share2}
            label="分享服務或 SSH"
            tour="machine-share"
            onClick={() => setSharing(true)}
          />
        )}
        {grants.length === 0 ? (
          <ValueRow label="尚無這類授權" disabled />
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
                      label={`停止與 ${name} 分享 ${machine.name}`}
                      onClick={() => setEnding(grant)}
                    >
                      停止分享
                    </RowButton>
                  ) : undefined
                }
              />
            );
          })
        )}
      </Section>

      <Columns>
        {machine.policy && (
          <Section
            caption="Portal 管理員"
            info="管理員可以查看機器狀態。SSH、root 和服務存取可分別設定，直到關閉為止。"
          >
            <NavigationRow
              icon={ShieldCheck}
              title="管理員存取"
              value={adminSummary(
                adminState(machine, effective.adminsAccounts, effective.adminsTunnel),
              )}
              href={nav.href(adminsView)}
              onNavigate={() => nav.go(adminsView)}
            />
          </Section>
        )}

        {machine.policy && (
          <Section
            caption="簽署者"
            info={
              <>
                分享服務或 SSH 時，增加權限需要簽署。變更 Mesh 連接埠也需要簽署。{" "}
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
          ending
            ? `停止與 ${ending.granteeName ?? personName(machine, ending.grantee)} 分享 ${machine.name}？`
            : ""
        }
        description={
          ending
            ? stopShareImpact(ending.permissions) +
              "從這筆分享移轉的連接埠權限也會撤回。其他獨立授權和對外網址不受影響。"
            : ""
        }
        confirmLabel="停止分享"
        onConfirm={() => void end()}
      />
    </>
  );
}
