import { History, RefreshCw, Share2, ShieldCheck, UsersRound } from "lucide-react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import {
  ActionRow,
  NavigationRow,
  ProfileRow,
  RowIcon,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import { listRequests } from "../api/client";
import type { MachineDetail } from "../api/types";
import { grantWords, grantWordsFor, inTime } from "../lib/format";
import { useConnect } from "../lib/query";
import { Columns } from "../lib/ui";
import { DocLink } from "@/features/docs/doc-link";
import { accessWords, endWords, whoName, type AccessRow } from "./access-model";
import { adminState, adminSummary } from "./admins";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { NetworkRules } from "./mesh-info";
import { canSignMesh } from "./mesh-read";
import { GatewayPorts, MachineRules } from "./mesh-rule-sheet";
import { effectivePolicy } from "./reductions";
import { joinEdit } from "./share";
import { useAccessEdit, useAccessRows, useSharing } from "./use-sharing";

/** 分享 (proposal §2.4): who can use what here, until when, and who can sign. */
export function AccessPage({ machine, access, nav, viewer }: MachineProps) {
  const effective = effectivePolicy(machine);
  const shares = useAccessRows(machine);
  const { rows, mesh, loading, error, retry } = shares;
  const sharing = useSharing(machine, shares);
  const confirming = useAccessEdit(machine);
  const signs = access.can("sign") && canSignMesh(machine);
  const [requests] = useConnect(["requests", "incoming"], (signal) =>
    listRequests("incoming", signal),
  );
  const pending =
    requests.status === "ready"
      ? requests.value.filter(
          (request) => request.machineId === machine.id && request.status === "PENDING",
        )
      : [];

  const history = { name: "machine", machine: machine.name, page: "history" } as const;
  const adminsView = { name: "machine", machine: machine.name, page: "admins" } as const;
  const serviceView = (service: string) =>
    ({ name: "machine", machine: machine.name, page: "service", service }) as const;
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

      <Section
        caption="誰可以使用"
        info="一個人或角色一列，包含服務、連接埠和 SSH。這裡的分享不會建立對外網址。"
      >
        {signs && (
          <ActionRow
            icon={Share2}
            label="分享"
            tour="machine-share"
            onClick={() => sharing.open()}
          />
        )}
        {signs && mesh?.renewed && (
          <ActionRow
            icon={RefreshCw}
            label="重新確認連線"
            detail="機器資料有更新，確認後才會生效"
            onClick={() => confirming.start({ title: "重新確認連線", edit: () => joinEdit })}
          />
        )}
        {error && error.code !== "mesh_review_required" && (
          <ActionRow icon={RefreshCw} label="重新載入連線" detail={error.message} onClick={retry} />
        )}
        {rows.map((row) => {
          const view = {
            name: "machine",
            machine: machine.name,
            page: "person",
            cid: row.who.id,
          } as const;
          return (
            <ProfileRow
              key={row.key}
              avatar={<RowAvatar row={row} />}
              name={whoName(row)}
              subtitle={rowLine(machine, row)}
              trailing={
                row.missing.length > 0 ? <StatusBadge label="尚未完成" tone="warn" /> : undefined
              }
              href={nav.href(view)}
              onNavigate={() => nav.go(view)}
            />
          );
        })}
        {rows.length === 0 && !loading && <ValueRow label="還沒有分享" disabled />}
      </Section>

      {signs && mesh && (
        <>
          <MachineRules machine={machine} mesh={mesh} isAdmin={viewer.isAdmin} />
          <GatewayPorts
            machine={machine}
            mesh={mesh}
            href={(service) => nav.href(serviceView(service))}
            onOpen={(service) => nav.go(serviceView(service))}
          />
        </>
      )}
      {/* Who may not read the rules themselves sees what the network says of them. */}
      {!signs && <NetworkRules machineId={machine.id} />}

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
                增加任何人的權限都要由簽署者簽署。{" "}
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
      {sharing.element}
      {confirming.sheet}
    </>
  );
}

export function RowAvatar({ row, large = false }: { row: AccessRow; large?: boolean }) {
  return row.who.type === "role" ? (
    <RowIcon icon={UsersRound} />
  ) : (
    <InitialAvatar
      name={row.name}
      className={large ? "size-10 text-[15px]" : "size-8 text-[13px]"}
    />
  );
}

/** 「jupyter、SSH（alice） · 剩 6 天」, and whether the machine has taken it yet. */
function rowLine(machine: MachineDetail, row: AccessRow): string {
  const shared = row.grants.length > 0 || row.mesh.some((rule) => !rule.deviceKey);
  const applied = machine.appliedPolicyVersion;
  const waiting =
    applied !== null &&
    [...row.grants, ...row.bound].some((grant) => grant.policyVersion > applied);
  return [
    shared
      ? accessWords(row)
      : row.bound
          .map((grant) => `${grantWords(grant)}（只限 ${grant.deviceLabel ?? "一台電腦"}）`)
          .join("、"),
    endWords(row.ends),
    waiting && (machine.online ? "等待機器確認" : "等待機器上線"),
  ]
    .filter(Boolean)
    .join(" · ");
}
