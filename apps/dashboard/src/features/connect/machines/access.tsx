import { History, Share2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { NavIconButton } from "@ncku-hsulab/ui/nav-actions";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { NavigationRow, ProfileRow, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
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
export function AccessPage({ machine, access, nav }: MachineProps) {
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
            info="管理員一律看得到這台設備的狀態；這裡決定他們能否 SSH 登入、以 root 登入或連到服務。不限期，直到關閉。"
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
                這台機器只接受簽署者用 Passkey 簽署的變更，入口和 HsuLab Connect
                都無法自行擴大存取。縮小存取不需簽署。{" "}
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
        description={ending ? stopShareImpact(ending.permissions) : ""}
        confirmLabel="停止分享"
        onConfirm={() => void end()}
      />
    </>
  );
}
