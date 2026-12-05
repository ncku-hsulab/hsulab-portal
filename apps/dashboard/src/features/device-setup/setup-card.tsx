import { useState } from "react";
import { Callout } from "@/components/callout";
import { browserToOpen, cardSnoozeMs, cardVisible } from "./model";
import { openDeviceSetup, rememberDevice } from "./store";
import { useDeviceSetup } from "./use-device-setup";

/**
 * 完成這台裝置的設定: the home page's first callout until this device is set up, or null. The
 * card opens the full screen again; ✕ hides it on this device for 7 days.
 */
export function useDeviceSetupCallout() {
  const setup = useDeviceSetup();
  // Read once per mount: the card does not appear or vanish while someone is looking at it.
  const [now] = useState(() => Date.now());
  if (!cardVisible(setup.plan, setup.memory, now)) return null;
  const left = setup.plan.steps;
  const detail =
    setup.install === "open-in-browser"
      ? `用 ${browserToOpen(setup.device)} 開啟`
      : left.length > 1
        ? "加入主畫面 · 開啟通知"
        : left[0] === "push"
          ? "開啟通知"
          : "加入主畫面";
  return (
    <Callout
      key="device-setup"
      tone="brand"
      icon={<img src="/app/icon-192.png" alt="" className="size-10 rounded-xl" />}
      title="完成這台裝置的設定"
      detail={detail}
      onOpen={openDeviceSetup}
      dismissLabel="7 天內不再顯示"
      onDismiss={() => rememberDevice({ cardHiddenUntil: Date.now() + cardSnoozeMs })}
    />
  );
}
