import { ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { browserToOpen, cardSnoozeMs, cardVisible } from "./model";
import { openDeviceSetup, rememberDevice } from "./store";
import { useDeviceSetup } from "./use-device-setup";

/**
 * 完成這台裝置的設定: on the home page until this device is set up. The card opens the full
 * screen again; ✕ hides it on this device for 7 days.
 */
export function DeviceSetupCard() {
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
    <section
      aria-labelledby="device-setup-card"
      className="-mx-4 mb-4 flex items-center bg-card motion-safe:animate-in motion-safe:fade-in-0 sm:mx-0 sm:rounded-2xl"
    >
      <button
        type="button"
        onClick={openDeviceSetup}
        className="group flex min-h-20 min-w-0 flex-1 items-center gap-4 py-4 pl-4 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/60 focus-visible:outline-none sm:rounded-l-2xl"
      >
        <img src="/app/icon-192.png" alt="" className="size-12 shrink-0 rounded-[14px]" />
        <span className="min-w-0 flex-1">
          <span
            id="device-setup-card"
            className="block text-[16px] font-semibold break-keep wrap-anywhere"
          >
            完成這台裝置的設定
          </span>
          <span className="mt-0.5 block text-[14px] text-muted-foreground">{detail}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-muted-foreground/70" aria-hidden />
      </button>
      <button
        type="button"
        aria-label="7 天內不再顯示"
        onClick={() => rememberDevice({ cardHiddenUntil: Date.now() + cardSnoozeMs })}
        className="grid w-12 shrink-0 place-items-center self-stretch text-muted-foreground hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none sm:rounded-r-2xl"
      >
        <X className="size-4" aria-hidden />
      </button>
    </section>
  );
}
