import { CalendarPlus, KeyRound } from "lucide-react";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, CopyRow, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
import type { Grant, MachineDetail } from "../api/types";
import type { Viewer } from "../connect-page";
import { grantWords, isLiveGrant, left, meshAddress } from "../lib/format";
import { useConnect } from "../lib/query";
import { portLabel, sshRule, sshRuleWords, useNetwork } from "../network/model";
import { extendDraft, newDraft } from "../requests/draft";
import type { useRequestSheet } from "../requests/request-sheet";
import { loadMachines, machinesKey } from "./machines-query";
import { portShares, type PortShare, type SharedMachine } from "./shared-access";

type Ask = ReturnType<typeof useRequestSheet>["ask"];

/** `other` gives everything `grant` does, on the same devices, for at least as long. */
function covers(other: Grant, grant: Grant): boolean {
  const end = (value: Grant) => (value.expiresAt ? Date.parse(value.expiresAt) : Infinity);
  return (
    end(other) > end(grant) &&
    grant.permissions.every((permission) => other.permissions.includes(permission)) &&
    (!other.sshAccounts.length ||
      (grant.sshAccounts.length > 0 &&
        grant.sshAccounts.every((account) => other.sshAccounts.includes(account)))) &&
    (other.deviceKeyId === null || other.deviceKeyId === grant.deviceKeyId)
  );
}

/**
 * The viewer's own live shares of a machine, without one an extension already replaces. An
 * administrator also receives everyone else's, and a role's share does not say who is in the role,
 * so for them only their personal ones count.
 */
export function myGrants(
  machine: Pick<MachineDetail, "grants" | "grantId">,
  viewer: Pick<Viewer, "id" | "isAdmin">,
  now = Date.now(),
): Grant[] {
  const mine = machine.grants.filter(
    (grant) =>
      isLiveGrant(grant, now) &&
      (grant.id === machine.grantId ||
        (grant.grantee.type === "user" ? grant.grantee.id === viewer.id : !viewer.isAdmin)),
  );
  return mine.filter((grant) => !mine.some((other) => covers(other, grant)));
}

/** 到期 with 延長使用時間: the end of a share, and the way past it. */
export function ShareEnd({
  machine,
  grant,
  label,
  ask,
}: {
  machine: Pick<MachineDetail, "id" | "name">;
  grant: Grant;
  label: string;
  ask: Ask;
}) {
  const { expiresAt } = grant;
  return (
    <ValueRow
      icon={CalendarPlus}
      label={label}
      // A share bound to one computer ends there only: the others keep their own row.
      detail={[
        expiresAt ? left(expiresAt) : "不限期",
        grant.deviceKeyId && `只限 ${grant.deviceLabel ?? "一台電腦"}`,
      ]
        .filter(Boolean)
        .join(" · ")}
      trailing={
        expiresAt && (
          <RowButton
            label={`延長使用 ${machine.name}`}
            onClick={() => ask(machine, extendDraft({ ...grant, expiresAt }))}
          >
            延長使用時間
          </RowButton>
        )
      }
    />
  );
}

/** 你的存取 on a member's 概覽: each share with its end, and asking for what it lacks. */
export function MemberAccess({
  machine,
  viewer,
  ask,
}: {
  machine: MachineDetail;
  viewer: Viewer;
  ask: Ask;
}) {
  const grants = myGrants(machine, viewer);
  const complete = machine.permissions.includes("SSH") && machine.permissions.includes("FORWARD");
  if (!grants.length && complete) return null;
  return (
    <Section caption="你的存取">
      {grants.map((grant) => (
        <ShareEnd
          key={grant.id}
          machine={machine}
          grant={grant}
          label={grantWords(grant)}
          ask={ask}
        />
      ))}
      {!complete && (
        <ActionRow
          icon={KeyRound}
          label="請求更多存取"
          onClick={() => ask(machine, newDraft(machine.permissions))}
        />
      )}
    </Section>
  );
}

/** The ports of this machine that the viewer's own computers may reach; undefined while unknown. */
export function useMyPorts(machineId: string): PortShare | undefined {
  const [network] = useNetwork();
  const [machines] = useConnect(machinesKey("mine"), loadMachines("mine"));
  if (network.status !== "ready" || machines.status !== "ready") return undefined;
  return portShares(network.value, machines.value.items).get(machineId);
}

/** Which ports, through which share; with `address`, also where to connect. */
export function PortRules({ share, address = false }: { share: PortShare; address?: boolean }) {
  return (
    <Section
      caption="開放給你的連接埠"
      info="從你已加入 Connect 的電腦連線。能不能連上，還要看機器是否在線、服務是否已啟動。"
    >
      {address && share.node.address && (
        <>
          <CopyRow label="內部名稱" value={meshAddress(share.node.name)} />
          <CopyRow label="位址" value={share.node.address} stack={false} />
        </>
      )}
      {share.rules.map((rule, index) => {
        const ssh = sshRule(rule);
        return (
          <ValueRow
            key={index}
            label={portLabel(rule.ports)}
            detail={[rule.source, ssh && sshRuleWords[ssh]].filter(Boolean).join(" · ")}
          />
        );
      })}
    </Section>
  );
}

/** A machine with no page for the viewer (only its ports are shared): what its page would say. */
export function PortsSheet({ row, onClose }: { row: SharedMachine; onClose: () => void }) {
  return (
    <EditSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={row.name}
      description={[row.kind === "LAB" ? "實驗室" : row.owner, row.online ? "線上" : "離線"]
        .filter(Boolean)
        .join(" · ")}
    >
      {row.share && <PortRules share={row.share} address />}
    </EditSheet>
  );
}
