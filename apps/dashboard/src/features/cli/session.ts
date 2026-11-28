/** One line of the scripted terminal session shown beside the steps. */
export type TerminalLine =
  | { kind: "command"; text: string }
  | { kind: "comment"; text: string }
  | { kind: "output"; text: string; tone: "ok" | "muted" };

/** The release the page names; update with each CLI release. */
export const CLI_VERSION = "v0.1.1";

const RAW = "https://raw.githubusercontent.com/ncku-hsulab/hsulab-cli/main";

export type Platform = "unix" | "windows";
export const install: Record<Platform, { label: string; command: string }> = {
  unix: { label: "macOS／Linux", command: `curl -fsSL ${RAW}/install.sh | sh` },
  windows: { label: "Windows", command: `irm ${RAW}/install.ps1 | iex` },
};

/** The session, one group of lines per step (安裝, 登入, 開始, 交給 AI agent). */
export function sessionFor(platform: Platform): TerminalLine[][] {
  return [
    [
      { kind: "command", text: install[platform].command },
      { kind: "output", tone: "ok", text: `已核對校驗碼與簽章，安裝 hsulab ${CLI_VERSION}` },
    ],
    [
      { kind: "command", text: "hsulab auth login" },
      { kind: "output", tone: "muted", text: "在瀏覽器核准 HsuLab CLI…" },
      { kind: "output", tone: "ok", text: "已登入，30 天內有效" },
    ],
    [
      { kind: "command", text: "hsulab expose 3000" },
      { kind: "output", tone: "ok", text: "閘道可以連到這台機器的 3000 埠" },
      { kind: "output", tone: "ok", text: "已公開 https://notebook.apps.hsulab.net" },
    ],
    [
      { kind: "comment", text: "# agent 讀完提示詞後" },
      { kind: "command", text: "hsulab agent guide" },
      { kind: "output", tone: "muted", text: "使用指南：登入、輸出格式、改動前先問你" },
      { kind: "command", text: "hsulab auth status" },
      { kind: "output", tone: "ok", text: "已登入，等你寫下任務" },
    ],
  ];
}
