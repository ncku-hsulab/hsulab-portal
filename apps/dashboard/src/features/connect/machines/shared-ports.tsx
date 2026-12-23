import { useMemo, type ReactNode } from "react";
import { ActionRow, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import type { Machine } from "../api/types";
import type { ConnectNav } from "../connect-page";
import { portLabel, useNetwork, type NetworkSnapshot } from "../network/model";
import type { MachineQuery } from "./filter";

type SourceMachine = Pick<Machine, "id" | "kind" | "mine" | "name" | "lastOnlineAt">;
type Target = NetworkSnapshot["nodes"][number] & {
  rules: string[];
  lastSeen: number;
  /** At least one rule opens a port, not just the status. */
  connects: boolean;
};

// Membership is a list of machine IDs. Never match by an account label, which may be stale or shared.
export function sharedTargets(network: NetworkSnapshot, machines: readonly SourceMachine[]) {
  const own = new Set(machines.filter((m) => m.mine && m.kind === "PERSONAL").map((m) => m.id));
  const seen = new Map(machines.map((m) => [m.id, Date.parse(m.lastOnlineAt ?? "") || 0]));
  const sources = new Map<string, string>();
  const names = new Map(machines.map((m) => [m.id, m.name]));
  for (const s of network.selectors) {
    if (s.type !== "role" && s.type !== "user" && s.type !== "group") continue;
    const matching = s.members.filter((id) => own.has(id));
    if (!matching.length) continue;
    const via =
      s.type === "user" ? "直接分享" : (s.type === "role" ? "角色" : "機器群組") + " · " + s.label;
    sources.set(
      s.id,
      matching.length === own.size
        ? via
        : via + "（" + matching.map((id) => names.get(id)).join("、") + "）",
    );
  }
  const nodes = new Map(network.nodes.map((n) => [n.id, n]));
  const targets = new Map<string, Target>();
  for (const grant of network.grants) {
    const node = nodes.get(grant.to);
    const source = sources.get(grant.selector);
    if (!node || !source || own.has(node.id)) continue;
    let target = targets.get(node.id);
    if (!target) {
      target = { ...node, rules: [], lastSeen: seen.get(node.id) ?? 0, connects: false };
      targets.set(node.id, target);
    }
    target.connects ||= grant.ports === "all" || grant.ports.length > 0;
    const ssh =
      grant.ports === "all" ||
      grant.ports.some((p) => p.proto === "TCP" && p.from <= 22 && p.to >= 22);
    target.rules.push(
      [source, portLabel(grant.ports), ssh && (grant.ssh ? "SSH 限已授權帳號" : "未授權 SSH 登入")]
        .filter(Boolean)
        .join(" · "),
    );
  }
  return [...targets.values()];
}

export function filterTargets(targets: Target[], query: MachineQuery) {
  const words = query.q.trim().toLowerCase().split(/\s+/);
  return targets
    .filter((n) => {
      if (query.kind !== "all" && n.kind !== query.kind) return false;
      if (query.state !== "all" && n.online !== (query.state === "online")) return false;
      const text = [n.name, n.owner, n.address, ...n.rules].join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort(
      (a, b) =>
        (query.sort !== "name" && Number(b.online) - Number(a.online)) ||
        (query.sort === "seen" && !a.online && b.lastSeen - a.lastSeen) ||
        a.name.localeCompare(b.name),
    );
}

export function SharedPorts({
  machines,
  nav,
  query,
  empty,
  noMatch,
}: {
  machines: Machine[];
  nav: ConnectNav;
  query: MachineQuery;
  empty: ReactNode;
  noMatch: ReactNode;
}) {
  const [network, retry] = useNetwork();
  const snapshot = network.status === "ready" ? network.value : null;
  const targets = useMemo(
    () => (snapshot ? sharedTargets(snapshot, machines) : []),
    [snapshot, machines],
  );
  if (network.status === "loading") return <ListSkeleton variant="value" rows={1} />;
  if (network.status === "error")
    return (
      <Section caption="Mesh 分享">
        <ActionRow label="重新載入分享" detail={network.message} onClick={retry} />
      </Section>
    );
  if (!targets.length) return empty;
  const shown = filterTargets(targets, query);
  if (!shown.length) return noMatch;
  return (
    <Section
      caption="Mesh 分享"
      info="這裡列出分享給你個人機器的設定。實際連線還要看兩端是否在線，以及服務是否已啟動。"
    >
      {shown.map((node) => {
        const view = { name: "machine", machine: node.name, page: "overview" } as const;
        const badges = (
          <span className="grid min-w-0 basis-full gap-1 text-[13px] font-normal leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            <span>
              {node.kind === "LAB" ? "實驗室" : node.owner} ·{" "}
              <span className="font-mono">{node.address ?? "尚無 Mesh IP"}</span> ·{" "}
              {node.online ? "線上" : "離線"}
            </span>
            {node.rules.map((rule, i) => (
              <span key={i}>{rule}</span>
            ))}
          </span>
        );
        return node.canOpen ? (
          <NavigationRow
            key={node.id}
            title={node.name}
            badges={badges}
            href={nav.href(view)}
            onNavigate={() => nav.go(view)}
          />
        ) : (
          <ValueRow key={node.id} label={node.name} badges={badges} />
        );
      })}
    </Section>
  );
}
