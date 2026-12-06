import type { CategoryList } from "../source";

/**
 * The 說明 categories, in order. A topic's `category` must be one of these ids (the checks fail
 * otherwise); `topics` orders the topics inside a category, and unlisted ones follow by title.
 */
export const categories: CategoryList = [
  {
    id: "apps",
    title: "應用與入口",
    summary: "把服務放上 HsuLab：書籤、單一登入、自架服務與存取保護。",
    topics: ["app-kinds", "sso-apps", "access-protection", "gateway-identity", "tokens"],
  },
  {
    id: "connect",
    title: "HsuLab Connect",
    summary: "讓沒有公開 IP 的機器也能開放服務、用 SSH 連入。",
    topics: ["connect-machines", "connect-paths", "connect-signing"],
  },
  {
    id: "account",
    title: "帳號與登入",
    summary: "登入方式、帳號安全與 NAS。",
    topics: ["account-signin", "sign-in-protection", "nas-mount"],
  },
  {
    id: "tools",
    title: "通知與工具",
    summary: "通知、公告與 hsulab 指令列工具。",
    topics: ["notifications", "cli"],
  },
];
