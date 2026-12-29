import { NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { EmptyState } from "@ncku-hsulab/ui/page-layout";
import type { ConnectNav } from "../connect-page";
import { canSignMesh } from "../machines/mesh-read";
import { sourceLabel } from "../machines/mesh-info";
import type { PortRule, PortShare } from "../machines/shared-access";
import { portText, portNumber } from "../services/types";
import type { UsableMachine } from "../services/usable";
import { sshRule, type NetworkSnapshot } from "./model";

function matches(query: string, ...fields: string[]) {
  const text = fields.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export function ruleText(rule: PortRule) {
  const ssh = sshRule(rule);
  const ports =
    rule.ports === "all"
      ? "所有連接埠"
      : rule.ports
          .filter((p) => p.proto !== "TCP" || p.from !== 22 || p.to !== 22)
          .map(portNumber)
          .join("、");
  return (
    [
      ports,
      ssh === "open"
        ? rule.owner
          ? "SSH"
          : "SSH 帳號（網頁終端機）"
        : ssh === "closed"
          ? "未開放 SSH"
          : "",
    ]
      .filter(Boolean)
      .join("，") || "只看狀態"
  );
}

export function PersonalAccess({
  machines,
  shares,
  query,
  manage,
  nav,
  open,
}: {
  machines: readonly UsableMachine[];
  shares: ReadonlyMap<string, PortShare>;
  query: string;
  manage: boolean;
  nav: ConnectNav;
  open: (id: string) => void;
}) {
  const rows = machines.flatMap((m) => {
    const services = m.services.filter((s) => !s.closed);
    const rules = shares.get(m.id)?.rules ?? [];
    const owner = rules.find((r) => r.owner);
    const canConfigure =
      m.mine &&
      (m.detail
        ? canSignMesh(m.detail) && m.detail.capabilities.includes("reduce")
        : m.machine?.canSign);
    const all = owner?.ports === "all" && owner.from.length > 0;
    if (manage ? !canConfigure : !services.length && !all) return [];
    const labels = services.map((s) =>
      s.login === "terminal" ? "SSH（網頁終端機）" : s.login === "computer" ? "SSH" : s.name,
    );
    if (all) labels.push("所有連接埠");
    const subtitle = manage
      ? owner
        ? "我的其他機器 · " + ruleText(owner)
        : "尚未允許其他個人機器連入"
      : [...new Set(labels)].join("、");
    if (
      !matches(
        query,
        m.name,
        m.owner,
        subtitle,
        ...services.flatMap((s) => [s.ports, s.type.label, ...s.sources]),
      )
    )
      return [];
    const target = { name: "machine", machine: m.name, page: "access" } as const;
    return [
      {
        mine: m.mine,
        row: (
          <NavigationRow
            key={m.id}
            title={m.name}
            subtitle={m.mine ? subtitle : m.owner + " · " + subtitle}
            detailLines={2}
            value={manage ? "設定" : m.online ? "線上" : "離線"}
            {...(manage
              ? { href: nav.href(target), onNavigate: () => nav.go(target) }
              : { onClick: () => open(m.id) })}
          />
        ),
      },
    ];
  });
  if (!rows.length)
    return (
      <EmptyState
        title={
          query.trim()
            ? "找不到符合的機器"
            : manage
              ? "目前沒有可設定的個人機器"
              : "目前沒有可連線的服務"
        }
        info={
          query.trim()
            ? undefined
            : manage
              ? "加入個人機器後，就能在這裡管理分享。"
              : "機器開放服務或其他人分享給你後，會顯示在這裡。"
        }
      />
    );
  return (
    <>
      {[true, false].map((mine) => {
        const items = rows.filter((r) => r.mine === mine);
        if (!items.length) return null;
        return (
          <Section
            key={String(mine)}
            caption={mine ? "我的機器" : "分享給我"}
            footer={manage ? "選擇機器，前往「分享」設定存取規則。" : undefined}
          >
            {items.map((r) => r.row)}
          </Section>
        );
      })}
    </>
  );
}

export function ConsoleRules({
  network,
  query,
  nav,
  open,
}: {
  network: NetworkSnapshot;
  query: string;
  nav: ConnectNav;
  open: (id: string) => void;
}) {
  const sources = new Map(network.selectors.map((s) => [s.id, s]));
  const nodes = new Map(network.nodes.map((n) => [n.id, n]));
  const groups = new Map<string, typeof network.grants>();
  for (const grant of network.grants) {
    const source = sources.get(grant.selector),
      node = nodes.get(grant.to);
    if (
      !source ||
      !node ||
      !matches(
        query,
        node.name,
        node.owner,
        sourceLabel(source),
        portText(grant.ports),
        grant.ssh ? "SSH" : "",
        ...(grant.ports === "all" ? [] : grant.ports.map(portNumber)),
        ...source.members.map((id) => nodes.get(id)?.name ?? ""),
      )
    )
      continue;
    const list = groups.get(grant.to) ?? [];
    list.push(grant);
    groups.set(grant.to, list);
  }
  if (!groups.size) return <EmptyState title="沒有符合的規則" />;
  return (
    <>
      {network.nodes.map((node) => {
        const grants = groups.get(node.id);
        if (!grants) return null;
        const target = { name: "machine", machine: node.name, page: "access" } as const;
        return (
          <Section
            key={node.id}
            caption={node.name + " · " + (node.kind === "LAB" ? "實驗室" : node.owner)}
          >
            {grants.map((g, i) => {
              const ssh = sshRule(g);
              return (
                <ValueRow
                  key={i}
                  label={sourceLabel(sources.get(g.selector)!)}
                  detail={portText(g.ports)}
                  detailLines={2}
                  value={
                    ssh === "open" ? "含 SSH 帳號" : ssh === "closed" ? "未開放 SSH" : undefined
                  }
                />
              );
            })}
            <NavigationRow
              title="查看存取設定"
              {...(node.canOpen
                ? { href: nav.href(target), onNavigate: () => nav.go(target) }
                : { onClick: () => open(node.id) })}
            />
          </Section>
        );
      })}
    </>
  );
}
