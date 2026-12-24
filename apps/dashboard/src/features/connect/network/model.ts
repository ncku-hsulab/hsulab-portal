import { z } from "zod";
import { connectRequest } from "../api/request";
import { useConnect, STREAM_DOWN_REFRESH_MS } from "../lib/query";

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
