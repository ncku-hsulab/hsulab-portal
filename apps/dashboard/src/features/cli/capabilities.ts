import { AppWindow, Bot, Cable, FileText, Globe, KeyRound, type LucideIcon } from "lucide-react";

/**
 * hsulab-cli › 可以做什麼: what the CLI is for, one group each (an icon, a name, one line and at
 * most one example). Detailed flags and formats live in the CLI's own docs (and `hsulab agent
 * guide` for agents). The commands match hsulab-cli's docs/commands/manifest.json (2026-12-04):
 * keep them in step when a group's command changes.
 */
export type Capability = {
  icon: LucideIcon;
  name: string;
  line: string;
  example?: string;
};

export const capabilities: Capability[] = [
  {
    icon: AppWindow,
    name: "應用",
    line: "建立書籤、單一登入應用與自架服務，設定存取保護與外部人員。",
    example: "hsulab app create",
  },
  {
    icon: Globe,
    name: "公開服務",
    line: "把這台電腦上的服務開成實驗室網址。",
    example: "hsulab expose 3000",
  },
  {
    icon: Cable,
    name: "HsuLab Connect",
    line: "加入機器、連到分享給你的服務、用 SSH 連線。",
    example: "hsulab connect machine add --ssh user@host",
  },
  {
    icon: FileText,
    name: "網站內容",
    line: "管理文章、發表物與個人公開頁。",
    example: "hsulab site content list",
  },
  {
    icon: KeyRound,
    name: "帳號與裝置",
    line: "登入、授權這台電腦簽署、產生腳本用的權杖。",
    example: "hsulab auth status",
  },
  {
    icon: Bot,
    name: "給 AI agent",
    line: "安裝 skill，讓 Claude Code、Codex、Cursor 會用 hsulab。",
    example: "hsulab agent skill install",
  },
];
