import { useSyncExternalStore } from "react";

const RAW = "https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main";

export type Platform = "unix" | "windows";
export const install: Record<Platform, { label: string; command: string }> = {
  unix: { label: "macOS／Linux", command: `curl -fsSL ${RAW}/install.sh | sh` },
  windows: { label: "Windows", command: `irm ${RAW}/install.ps1 | iex` },
};

const noSubscribe = () => () => {};

/** The system of the computer this page is open on: only for commands to run on that computer. */
export function useThisPlatform(): Platform {
  return useSyncExternalStore<Platform>(
    noSubscribe,
    () => (/Windows/.test(navigator.userAgent) ? "windows" : "unix"),
    () => "unix",
  );
}
