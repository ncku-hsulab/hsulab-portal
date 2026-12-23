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
export const readNetwork = async (signal?: AbortSignal) =>
  networkSchema.parse(await connectRequest("/mesh-network", { signal }));
export function useNetwork() {
  return useConnect(["mesh-network"], readNetwork, { fallbackMs: STREAM_DOWN_REFRESH_MS });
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
        name: kind === "gateway" ? "網址閘道" : "網頁終端機",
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
    return [{ selector, target, ports: portLabel(g.ports), ssh: g.ssh }];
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
        links.push({ from, to: target.id, via: selector.label, ports, ssh });
      }
    }
    return links;
  }
  const dense = grants.reduce((n, g) => n + g.selector.ids.size, 0) > 3000;
  return { nodes, links: dense ? [] : expand(), linksFor: dense ? expand : undefined };
}
