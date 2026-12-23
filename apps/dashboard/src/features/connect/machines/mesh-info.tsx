import { useMemo, useState, type ReactNode } from "react";
import { Network } from "lucide-react";
import { ActionRow, CopyRow, GroupAction, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import type { ConnectNav } from "../connect-page";
import { meshAddress } from "../lib/format";
import {
  entranceNames,
  portLabel,
  sshRule,
  sshRuleWords,
  useNetwork,
  type NetworkSnapshot,
} from "../network/model";

type Source = NetworkSnapshot["selectors"][number];

function sourceLabel(source: Source) {
  switch (source.type) {
    case "owner-machines":
      return "同帳號的其他機器";
    case "role":
      return `角色 · ${source.label}`;
    case "group":
      return `機器群組 · ${source.label}`;
    case "user":
      return `成員 · ${source.label}`;
    case "gateway":
    case "web-terminal":
      return entranceNames[source.type];
  }
}

// Present configured inbound rules, not a claim that the viewer can reach a
// host. Only the signed network directory supplies the Mesh IP and DNS name.
export function machineNetwork(snapshot: NetworkSnapshot, machineId: string) {
  const node = snapshot.nodes.find((item) => item.id === machineId);
  if (!node?.address) return null;
  const sources = new Map(snapshot.selectors.map((source) => [source.id, source]));
  const rules = snapshot.grants.flatMap((grant) => {
    if (grant.to !== node.id) return [];
    const source = sources.get(grant.selector);
    if (!source) return [];
    const ssh = sshRule(grant);
    return [
      {
        label: sourceLabel(source),
        ports: portLabel(grant.ports),
        ssh: ssh ? sshRuleWords[ssh] : undefined,
        wildcard: grant.ports === "all",
      },
    ];
  });
  // Put wildcard grants first so a collapsed list cannot conceal broad access.
  rules.sort((a, b) => Number(b.wildcard) - Number(a.wildcard));
  return { address: node.address, name: meshAddress(node.name), rules };
}

const PREVIEW_RULES = 3;

/** How other machines reach this one: its internal name and address. Who may is on 分享. */
export function MeshInfo({
  machineId,
  nav,
  confirm,
}: {
  machineId: string;
  nav: ConnectNav;
  /** For the owner, until they have signed who may reach the machine: the way to do it. */
  confirm?: ReactNode;
}) {
  const [network, retry] = useNetwork();
  const slow = useDelayedPending(network.status === "loading");
  const snapshot = network.status === "ready" ? network.value : null;
  const summary = useMemo(
    () => snapshot && machineNetwork(snapshot, machineId),
    [snapshot, machineId],
  );
  const lab = snapshot?.nodes.find((node) => node.id === machineId)?.kind === "LAB";
  return (
    <Section
      caption="連線"
      info="已加入 Connect 的電腦用內部名稱或位址連到這台機器。位址是 Connect 內部的 IP，外面連不到。"
      action={
        <GroupAction icon={Network} onClick={() => nav.go({ name: "network" })}>
          網路地圖
        </GroupAction>
      }
    >
      {network.status === "error" ? (
        <ActionRow label="重新載入網路資料" detail={network.message} onClick={retry} />
      ) : network.status === "loading" ? (
        slow && <ValueRow label="網路資料" value="讀取中…" />
      ) : !summary ? (
        <>
          <ValueRow
            label="還不能連線"
            detail={confirm ? undefined : `等${lab ? "管理員" : "擁有者"}確認`}
          />
          {confirm}
        </>
      ) : (
        <>
          <CopyRow label="內部名稱" value={summary.name} />
          <CopyRow label="位址" value={summary.address} stack={false} />
        </>
      )}
    </Section>
  );
}

/**
 * The open ports as the network lists them, to read, for someone who manages the machine but does
 * not sign it. Only its signer can change or stop them.
 */
export function NetworkRules({ machineId }: { machineId: string }) {
  const [network] = useNetwork();
  const [expanded, setExpanded] = useState(false);
  const rules =
    network.status === "ready" ? (machineNetwork(network.value, machineId)?.rules ?? []) : [];
  if (!rules.length) return null;
  return (
    <Section caption="開放的連接埠" info="由擁有者簽署，只有他能變更。只列出已有對應機器的對象。">
      {rules.slice(0, expanded ? undefined : PREVIEW_RULES).map((rule, index) => (
        <ValueRow
          key={index}
          label={rule.label}
          badges={
            <span className="basis-full text-[13px] font-normal leading-5 text-muted-foreground [overflow-wrap:anywhere]">
              {rule.ports}
              {rule.ssh && ` · ${rule.ssh}`}
            </span>
          }
        />
      ))}
      {rules.length > PREVIEW_RULES && (
        <ActionRow
          label={expanded ? "收合清單" : `顯示其他 ${rules.length - PREVIEW_RULES} 項`}
          onClick={() => setExpanded((previous) => !previous)}
        />
      )}
    </Section>
  );
}
