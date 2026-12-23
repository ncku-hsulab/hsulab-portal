import { z } from "zod";
import { connectRequest } from "../api/request";
import { useConnect, STREAM_DOWN_REFRESH_MS } from "../lib/query";
import type { MapLink, MapNode } from "./map-model";

const grant = z.object({
  to: z.string(),
  selector: z.string(),
  ssh: z.boolean(),
  ports: z.union([
    z.literal("all"),
    z.array(
      z.object({
        proto: z.enum(["TCP", "UDP"]),
        from: z.int().min(1).max(65535),
        to: z.int().min(1).max(65535),
      }),
    ),
  ]),
});
export const networkSchema = z.object({
  nodes: z.array(
    z.object({
      id: z.string(),
      owner: z.string(),
      name: z.string(),
      kind: z.enum(["LAB", "PERSONAL"]),
      online: z.boolean(),
      address: z.string().nullable(),
      canOpen: z.boolean(),
    }),
  ),
  selectors: z.array(
    z.object({
      id: z.string(),
      type: z.enum(["owner-machines", "user", "role", "group", "gateway", "web-terminal"]),
      label: z.string(),
      members: z.array(z.string()),
      /** The caller is one of these sources, also without a machine of their own to list. */
      mine: z.boolean().optional(),
    }),
  ),
  grants: z.array(grant),
});
export type NetworkGrant = z.infer<typeof grant>;
export type NetworkSnapshot = z.infer<typeof networkSchema>;

export function portLabel(ports: NetworkGrant["ports"]) {
  if (ports === "all") return "所有 TCP、UDP 連接埠及 ping";
  if (!ports.length) return "只讀，僅能查看狀態";
  return ports
    .map((p) => p.proto + " " + (p.from === p.to ? p.from : p.from + "–" + p.to))
    .join("、");
}
/** 「連接埠 8080」: a rule's ports in a few words, for a list row. */
export function portWords(ports: NetworkGrant["ports"]) {
  if (ports === "all") return "所有連接埠";
  if (!ports.length) return "狀態";
  const range = (p: { from: number; to: number }) =>
    p.from === p.to ? String(p.from) : p.from + "–" + p.to;
  const of = (proto: "TCP" | "UDP") => ports.filter((p) => p.proto === proto).map(range);
  const tcp = of("TCP"),
    udp = of("UDP");
  return [tcp.length && "連接埠 " + tcp.join("、"), udp.length && "UDP " + udp.join("、")]
    .filter(Boolean)
    .join("、");
}

/**
 * Whether a rule lets its sources log in with SSH: opening port 22 is not enough, the rule must
 * also name accounts. Null when it does not reach port 22 at all.
 */
export function sshRule(grant: Pick<NetworkGrant, "ports" | "ssh">): "open" | "closed" | null {
  const reaches =
    grant.ports === "all" ||
    grant.ports.some((p) => p.proto === "TCP" && p.from <= 22 && p.to >= 22);
  return reaches ? (grant.ssh ? "open" : "closed") : null;
}
export const sshRuleWords = { open: "可用 SSH", closed: "SSH 需要另外開放" } as const;

/** What the two entrances are called wherever the network is shown. */
export const entranceNames = { gateway: "對外網址", "web-terminal": "網頁終端機" } as const;

export const readNetwork = async (signal?: AbortSignal) =>
  networkSchema.parse(await connectRequest("/mesh-network", { signal }));
export function useNetwork({ enabled = true } = {}) {
  return useConnect(["mesh-network"], readNetwork, {
    enabled,
    fallbackMs: STREAM_DOWN_REFRESH_MS,
  });
}

// A large group shares one set of sources. Expand only a focused machine's
// links if the complete view would require thousands of SVG paths.
export function graphOf(snapshot: NetworkSnapshot) {
  const nodes: MapNode[] = [...snapshot.nodes];
  const sources = new Map(snapshot.selectors.map((s) => [s.id, { ...s, ids: new Set(s.members) }]));
  for (const kind of ["gateway", "web-terminal"] as const) {
    if (snapshot.selectors.some((s) => s.type === kind))
      nodes.push({
        id: kind,
        kind: kind === "gateway" ? "GATEWAY" : "TERMINAL",
        name: entranceNames[kind],
        online: true,
        owner: "",
        address: null,
      });
  }
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const grants = snapshot.grants.flatMap((g) => {
    const selector = sources.get(g.selector),
      target = byId.get(g.to);
    if (!selector || !target || g.ports.length === 0) return [];
    return [{ selector, target, ports: portLabel(g.ports), ssh: sshRule(g) }];
  });
  function expand(focus?: string) {
    const links: MapLink[] = [];
    for (const { selector, target, ports, ssh } of grants) {
      const ids =
        focus && focus !== target.id ? (selector.ids.has(focus) ? [focus] : []) : selector.ids;
      for (const from of ids) {
        const source = byId.get(from);
        if (!source || from === target.id) continue;
        if (
          (selector.type === "role" || selector.type === "user") &&
          source.kind === "PERSONAL" &&
          target.kind === "PERSONAL" &&
          source.owner === target.owner
        )
          continue;
        // An entrance is its own only source: naming it again would repeat the row's name.
        const via = selector.type === "gateway" || selector.type === "web-terminal";
        links.push({ from, to: target.id, via: via ? "" : selector.label, ports, ssh });
      }
    }
    return links;
  }
  const dense = grants.reduce((n, g) => n + g.selector.ids.size, 0) > 3000;
  return { nodes, links: dense ? [] : expand(), linksFor: dense ? expand : undefined };
}
