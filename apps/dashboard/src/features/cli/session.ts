/** The release the page names; update with each CLI release. */
export const CLI_VERSION = "v0.1.1";

const RAW = "https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main";

export type Platform = "unix" | "windows";
export const install: Record<Platform, { label: string; command: string }> = {
  unix: { label: "macOS／Linux", command: `curl -fsSL ${RAW}/install.sh | sh` },
  windows: { label: "Windows", command: `irm ${RAW}/install.ps1 | iex` },
};
