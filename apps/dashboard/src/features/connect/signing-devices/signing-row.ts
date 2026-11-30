import { Signature } from "lucide-react";
import type { DrillItem } from "@/components/drill-list";
import { getDeviceChain } from "../api/client";
import { useConnect } from "../lib/query";

/**
 * The 「簽名裝置」 row on 帳號安全 (D7): only once the person has a signer chain. While the
 * Connect read is loading or has failed the row is simply absent; 帳號安全 never shows an error
 * for it.
 */
export function useSigningDevicesRow(): DrillItem | null {
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal));
  if (chain.status !== "ready") return null;
  const count = chain.value.keys.filter((key) => !key.revokedAt && key.kind !== "MACHINE").length;
  if (count === 0) return null;
  return {
    href: "/security/signing",
    icon: Signature,
    title: "簽名裝置",
    summary: `${count} 把 · 為 HsuLab Connect 的機器簽署變更`,
  };
}
