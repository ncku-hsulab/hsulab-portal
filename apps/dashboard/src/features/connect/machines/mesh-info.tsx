import { useMemo, useState, type ReactNode } from "react";
import { Network } from "lucide-react";
import { ActionRow, CopyRow, GroupAction, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import type { ConnectNav } from "../connect-page";
import { meshAddress } from "../lib/format";
import { portLabel, useNetwork, type NetworkGrant, type NetworkSnapshot } from "../network/model";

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
      return "網址閘道";
    case "web-terminal":
      return "網頁終端機";
  }
}

function sshScope(grant: NetworkGrant) {
  const { ports } = grant;
  if (ports !== "all" && !ports.some((r) => r.proto === "TCP" && r.from <= 22 && r.to >= 22))
    return undefined;
  return grant.ssh ? "SSH 限已授權帳號" : "未授權 SSH 登入";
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
    return [
      {
        label: sourceLabel(source),
        ports: portLabel(grant.ports),
        ssh: sshScope(grant),
        wildcard: grant.ports === "all",
      },
    ];
  });
  // Put wildcard grants first so a collapsed list cannot conceal broad access.
  rules.sort((a, b) => Number(b.wildcard) - Number(a.wildcard));
  return { address: node.address, name: meshAddress(node.name), rules };
}

const PREVIEW_RULES = 3;

/** One source of truth for the overview and the sharing page. */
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
  /** Offered while no signed policy names the machine's current address. */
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
  const [expanded, setExpanded] = useState(false);
  return (
    <Section
      caption={hideAddress ? "連接埠分享" : "Mesh 網路"}
      info="清單只顯示已有對應機器的授權。SSH 另需帳號授權，對外網址的訪客權限由閘道管理。"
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
          <ValueRow label="Mesh IP" value={confirm || children ? "待確認" : "待擁有者確認"} />
          {confirm}
        </>
      ) : (
        <>
          {!hideAddress && (
            <>
              <CopyRow label="Mesh IP" value={summary.address} stack={false} />
              <CopyRow
                label="內部名稱"
                value={summary.name}
                info="可從已獲授權的 Connect 機器使用。"
              />
            </>
          )}
          {!summary.rules.length && <ValueRow label="連接埠" value="目前沒有符合的來源機器" />}
          {summary.rules.slice(0, expanded ? undefined : PREVIEW_RULES).map((rule, index) => (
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
          {summary.rules.length > PREVIEW_RULES && (
            <ActionRow
              label={expanded ? "收合清單" : `顯示其他 ${summary.rules.length - PREVIEW_RULES} 項`}
              onClick={() => setExpanded((previous) => !previous)}
            />
          )}
        </>
      )}
    </Section>
  );
}
