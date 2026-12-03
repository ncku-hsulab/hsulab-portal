/*
 * 設定這台裝置 (user decision, 2026-12-03): after the first sign-in on a device, a full-screen
 * step adds the portal to the home screen, then turns on push. This file is the pure part: what
 * the device is, which steps are left, and what this device remembers. No DOM access here.
 */

export type Platform = "ios" | "android" | "desktop";
export type Browser = "safari" | "chrome" | "edge" | "firefox" | "samsung" | "other";
export type InAppBrowser = "LINE" | "Facebook" | "Instagram" | "Messenger" | "WeChat";
export type Device = { platform: Platform; browser: Browser; inApp: InAppBrowser | null };

/** Apps whose built-in browser cannot install the portal or keep its sign-in; Messenger before Facebook. */
const inAppPatterns: [InAppBrowser, RegExp][] = [
  ["WeChat", /MicroMessenger/i],
  ["LINE", /\bLine\/\d/],
  ["Instagram", /\bInstagram\b/],
  ["Messenger", /MessengerForiOS|MessengerLite|FB_IAB\/(?:Orca|MESSENGER)|FBAN\/Orca/],
  ["Facebook", /FBAN\/|FBAV\/|FB_IAB\//],
];

/** iPadOS reports a desktop Mac user agent; touch points tell them apart. */
export function detectDevice(userAgent: string, maxTouchPoints: number): Device {
  const platform: Platform =
    /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
      ? "ios"
      : /Android/.test(userAgent)
        ? "android"
        : "desktop";
  const inApp = inAppPatterns.find(([, pattern]) => pattern.test(userAgent))?.[0] ?? null;
  return { platform, browser: browserOf(userAgent, platform), inApp };
}

function browserOf(userAgent: string, platform: Platform): Browser {
  if (platform === "ios") {
    if (/CriOS\//.test(userAgent)) return "chrome";
    if (/EdgiOS\//.test(userAgent)) return "edge";
    if (/FxiOS\//.test(userAgent)) return "firefox";
    // Other iOS apps (Google app, Opera) add their own token; plain Safari has none.
    return /Safari\//.test(userAgent) && !/OPiOS|GSA\/|YaBrowser/.test(userAgent)
      ? "safari"
      : "other";
  }
  if (/SamsungBrowser\//.test(userAgent)) return "samsung";
  if (/Edg(?:e|A)?\//.test(userAgent)) return "edge";
  if (/Firefox\//.test(userAgent)) return "firefox";
  if (/OPR\/|Opera/.test(userAgent)) return "other";
  if (/Chrome\/|Chromium\//.test(userAgent)) return "chrome";
  if (/Safari\//.test(userAgent)) return "safari";
  return "other";
}

/** 用 Safari 開啟 on Apple devices, 用 Chrome 開啟 elsewhere. */
export const browserToOpen = (device: Device) => (device.platform === "ios" ? "Safari" : "Chrome");

/**
 * How step 1 (加入主畫面) is done here:
 * - installed: running from the home screen / app window, or seen installed on this device;
 * - open-in-browser: an app's built-in browser, which cannot install;
 * - prompt: the browser offered its own install sheet (a real 安裝 button);
 * - ios: the share sheet's 加入主畫面;
 * - android-menu / desktop-menu: the browser menu, when no install sheet was offered;
 * - mac-safari: 檔案 › 加入 Dock;
 * - unavailable: this browser cannot install web apps (desktop Firefox and the like).
 */
export type InstallStep =
  | "installed"
  | "open-in-browser"
  | "prompt"
  | "ios"
  | "android-menu"
  | "desktop-menu"
  | "mac-safari"
  | "unavailable";

export function installStep(state: {
  device: Device;
  standalone: boolean;
  /** Installed earlier on this device (`appinstalled`, or once opened as the app). */
  installedBefore: boolean;
  canPrompt: boolean;
}): InstallStep {
  const { device } = state;
  if (state.standalone || state.installedBefore) return "installed";
  if (device.inApp) return "open-in-browser";
  if (state.canPrompt) return "prompt";
  if (device.platform === "ios") return "ios";
  if (device.platform === "android")
    return device.browser === "firefox" || device.browser === "other"
      ? "unavailable"
      : "android-menu";
  if (device.browser === "chrome" || device.browser === "edge") return "desktop-menu";
  if (device.browser === "safari") return "mac-safari";
  return "unavailable";
}

/** What the browser says about push (see `notifications/push.ts`). */
export type PushSupport = "unsupported" | "install-first" | "denied" | "prompt" | "granted";

/**
 * Step 2 (開啟通知):
 * - done: permission granted and this browser's subscription is on the account;
 * - ask: a tap asks for permission (or, already granted, just subscribes);
 * - denied: blocked; show where to allow it again instead of asking;
 * - install-first: iPhone/iPad in a browser tab, where push does not exist;
 * - unavailable: no push here, or the server has no push keys;
 * - unknown: still reading the account's devices.
 */
export type PushStep = "done" | "ask" | "denied" | "install-first" | "unavailable" | "unknown";

export function pushStep(state: {
  support: PushSupport;
  /** The server's push key: null when push is not configured; undefined while reading. */
  publicKey: string | null | undefined;
  /** This browser's subscription is one of the account's devices; undefined while reading. */
  subscribedHere: boolean | undefined;
}): PushStep {
  if (state.support === "unsupported") return "unavailable";
  if (state.support === "install-first") return "install-first";
  if (state.publicKey === undefined) return "unknown";
  if (state.publicKey === null) return "unavailable";
  if (state.support === "denied") return "denied";
  if (state.support === "granted" && state.subscribedHere === undefined) return "unknown";
  return state.support === "granted" && state.subscribedHere ? "done" : "ask";
}

export type SetupStepId = "install" | "push";

export type SetupPlan = {
  /** The steps the screen walks through, in order; done ones are left out. */
  steps: SetupStepId[];
  /** Nothing left to do on this device (or nothing this browser can do). */
  complete: boolean;
  /** Not every fact is known yet: nothing opens until it is. */
  pending: boolean;
};

export function setupPlan(install: InstallStep, push: PushStep): SetupPlan {
  const steps: SetupStepId[] = [];
  if (install !== "installed" && install !== "unavailable") steps.push("install");
  // An in-app browser first moves to a real one; its push step comes there.
  if (install !== "open-in-browser" && push !== "done" && push !== "unavailable") {
    if (push !== "unknown") steps.push("push");
  }
  const pending = push === "unknown" && install !== "open-in-browser";
  return { steps, complete: !pending && steps.length === 0, pending };
}

/** Whether the push step can be done on this screen right now (not only after installing). */
export const pushReachable = (push: PushStep) => push === "ask" || push === "denied";

/** Where to allow notifications again once the browser has blocked them. */
export function deniedHelp(device: Device, standalone: boolean): string[] {
  if (device.platform === "ios")
    return ["打開「設定」App", "點「通知」，再點「單一入口」", "開啟「允許通知」"];
  if (device.platform === "android" && standalone)
    return ["長按主畫面的單一入口圖示", "點「應用程式資訊」›「通知」", "開啟通知"];
  if (device.browser === "safari")
    return ["點選單列的「Safari」›「設定」", "選「網站」›「通知」", "把這個網站改為「允許」"];
  if (device.browser === "firefox")
    return ["點網址列左側的權限圖示", "移除「已封鎖通知」", "重新整理這一頁"];
  return [
    standalone ? "點視窗上方的網站資訊圖示" : "點網址列左側的網站資訊圖示",
    "找到「通知」",
    "改為「允許」",
  ];
}

/** What this device remembers (localStorage; each home-screen app on iOS has its own). */
export type SetupMemory = {
  /** The full screen has opened once on this device. */
  shown: boolean;
  /** The portal was installed here (seen as the app, or `appinstalled`). */
  installed: boolean;
  /** The home card stays away until then (epoch ms). */
  cardHiddenUntil: number | null;
};

export const setupMemoryKey = "hsulab.portal.device-setup";
export const emptyMemory: SetupMemory = { shown: false, installed: false, cardHiddenUntil: null };
export const cardSnoozeMs = 7 * 24 * 60 * 60 * 1000;

export function parseMemory(raw: string | null): SetupMemory {
  try {
    const value: unknown = JSON.parse(raw ?? "null");
    if (!value || typeof value !== "object") return emptyMemory;
    const record = value as Record<string, unknown>;
    return {
      shown: record.shown === true,
      installed: record.installed === true,
      cardHiddenUntil:
        typeof record.cardHiddenUntil === "number" && Number.isFinite(record.cardHiddenUntil)
          ? record.cardHiddenUntil
          : null,
    };
  } catch {
    return emptyMemory;
  }
}

/** Storage can be missing or blocked: that reads as a device that remembers nothing. */
export function readMemory(storage: Pick<Storage, "getItem"> | undefined): SetupMemory {
  try {
    return parseMemory(storage?.getItem(setupMemoryKey) ?? null);
  } catch {
    return emptyMemory;
  }
}

export function writeMemory(storage: Pick<Storage, "setItem"> | undefined, memory: SetupMemory) {
  try {
    storage?.setItem(setupMemoryKey, JSON.stringify(memory));
  } catch {
    // The screen may show once more on the next visit; nothing else depends on it.
  }
}

/** The full screen opens by itself once per device, when something is left and nothing else is on screen. */
export const shouldAutoOpen = (plan: SetupPlan, memory: SetupMemory, busyElsewhere: boolean) =>
  !memory.shown && !plan.pending && !plan.complete && !busyElsewhere;

/** The home card: until setup is complete, unless dismissed in the last 7 days. */
export const cardVisible = (plan: SetupPlan, memory: SetupMemory, now: number) =>
  !plan.pending &&
  !plan.complete &&
  (memory.cardHiddenUntil === null || now >= memory.cardHiddenUntil);
