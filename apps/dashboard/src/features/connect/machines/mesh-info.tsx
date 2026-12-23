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

/**
 * How other machines reach this one. 概覽 (default) shows where: the address and the internal
 * name. 分享 (`hideAddress`) shows who: the port rules, which are nowhere else.
 */
export function MeshInfo({
  machineId,
  nav,
  hideAddress = false,
  confirm,
  children,
}: {
  machineId: string;
  nav: ConnectNav;
  hideAddress?: boolean;
  /** For the owner, until they have signed who may reach the machine: the way to do it. */
  confirm?: ReactNode;
  children?: ReactNode;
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
      caption={hideAddress ? "連接埠分享" : "連線"}
      info={
        hideAddress
          ? "清單只顯示已有對應機器的授權。SSH 另需帳號授權，對外網址的訪客權限由閘道管理。"
          : "已加入 Connect 的電腦用內部名稱或位址連到這台機器。位址是 Connect 內部的 IP，外面連不到。"
      }
      action={
        <GroupAction icon={Network} onClick={() => nav.go({ name: "network" })}>
          網路地圖
        </GroupAction>
      }
    >
      {children}
      {network.status === "error" ? (
        <ActionRow label="重新載入網路資料" detail={network.message} onClick={retry} />
      ) : network.status === "loading" ? (
        slow && <ValueRow label="網路資料" value="讀取中…" />
      ) : !summary ? (
        <>
          <ValueRow
            label="還不能連線"
            detail={confirm || hideAddress ? undefined : `等${lab ? "管理員" : "擁有者"}確認`}
          />
          {confirm}
        </>
      ) : hideAddress ? (
        <Rules rules={summary.rules} />
      ) : (
        <>
          <CopyRow label="內部名稱" value={summary.name} />
          <CopyRow label="位址" value={summary.address} stack={false} />
        </>
      )}
    </Section>
  );
}

function Rules({ rules }: { rules: NonNullable<ReturnType<typeof machineNetwork>>["rules"] }) {
  const [expanded, setExpanded] = useState(false);
  if (!rules.length) return <ValueRow label="還沒有人可以連線" tone="muted" />;
  return (
    <>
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
    </>
  );
}
