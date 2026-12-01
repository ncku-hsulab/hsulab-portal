import { Signature } from "lucide-react";
import type { DrillItem } from "@/components/drill-list";
import { getDeviceChain, listMachines, listRequests } from "../api/client";
import type { AccessRequest, DeviceChain, Machine } from "../api/types";
import { useConnectAvailability } from "../lib/availability";
import { useConnect, type ConnectResource } from "../lib/query";

/**
 * Whether 帳號安全 shows 「簽名裝置」 (user decision, 2026-11-30): with a chain (`chain`), or
 * without one when the person has used Connect (`missing`): owns or has been shared a machine,
 * or has sent or received an access request. Null for people who never used Connect, and while
 * any of the reads is loading or has failed. Pure, for tests.
 */
export function signingState(
  chain: ConnectResource<DeviceChain>,
  machines: ConnectResource<{ items: Machine[] }>,
  incoming: ConnectResource<AccessRequest[]>,
  outgoing: ConnectResource<AccessRequest[]>,
): "chain" | "missing" | null {
  if (chain.status !== "ready") return null;
  if (chain.value.keys.some((key) => !key.revokedAt && key.kind !== "MACHINE")) return "chain";
  if (machines.status !== "ready" || incoming.status !== "ready" || outgoing.status !== "ready")
    return null;
  const usedConnect =
    machines.value.items.some((machine) => machine.mine || machine.permissions.length > 0) ||
    incoming.value.length > 0 ||
    outgoing.value.length > 0;
  return usedConnect ? "missing" : null;
}

/** The 簽名裝置 row for a list of sections; without a chain it leads to 建立簽名鏈. */
export function signingRow(
  chain: ConnectResource<DeviceChain>,
  machines: ConnectResource<{ items: Machine[] }>,
  incoming: ConnectResource<AccessRequest[]>,
  outgoing: ConnectResource<AccessRequest[]>,
): DrillItem | null {
  const state = signingState(chain, machines, incoming, outgoing);
  if (state === null || chain.status !== "ready") return null;
  const count = chain.value.keys.filter((key) => !key.revokedAt && key.kind !== "MACHINE").length;
  return state === "chain"
    ? {
        href: "/security/signing",
        icon: Signature,
        title: "簽名裝置",
        summary: `${count} 把 · 為 HsuLab Connect 的機器簽署變更`,
      }
    : {
        href: "/security/signing",
        icon: Signature,
        title: "簽名裝置",
        summary: "還沒有簽名鏈 · 建立後才能為機器簽署",
      };
}

/** The reads behind `signingState`; nothing is read until Connect has answered its probe. */
function useSigningReads() {
  // Not even the token exchange until Connect has answered the app's one probe.
  const up = useConnectAvailability() === "up";
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    enabled: up,
  });
  // The Connect-use reads are needed only when there is no chain yet.
  const enabled =
    up &&
    chain.status === "ready" &&
    !chain.value.keys.some((key) => !key.revokedAt && key.kind !== "MACHINE");
  const [machines] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal), {
    enabled,
  });
  const [incoming] = useConnect(
    ["requests", "incoming"],
    (signal) => listRequests("incoming", signal),
    { enabled },
  );
  const [outgoing] = useConnect(
    ["requests", "outgoing"],
    (signal) => listRequests("outgoing", signal),
    { enabled },
  );
  return [chain, machines, incoming, outgoing] as const;
}

export function useSigningDevicesRow(): DrillItem | null {
  return signingRow(...useSigningReads());
}

/** For 帳號安全 › 概覽: whether a chain exists, is missing, or does not apply (null). */
export function useSigningState(): "chain" | "missing" | null {
  return signingState(...useSigningReads());
}
