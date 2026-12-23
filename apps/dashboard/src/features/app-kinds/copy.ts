/**
 * The words of 新增應用 and its 說明 dialog, in one place. docs/APP-KINDS.md is the long form
 * for people reading the repository: change both together. The picker tells the kinds apart; the
 * 說明 dialog carries only what the picker leaves open. They never repeat each other's sentences.
 */
import type { NewKind } from "@/features/catalog/views";
import type { DocTarget } from "@/features/docs/links";

/**
 * The 新增應用 picker's words: a short line per kind (≤ 14 characters) and two or three short
 * points. Deliberately not the 說明 dialog's sentences (that one explains; this one tells apart).
 */
export const picker: Record<NewKind, { short: string; points: string[] }> = {
  bookmark: {
    short: "只放連結",
    points: ["控制誰在目錄看得到", "網址本身不受保護", "例：課程網站、Overleaf"],
  },
  sso: {
    short: "接上已架好的服務",
    points: ["用 HsuLab 帳號登入", "OIDC 或 SAML", "例：GitLab、Grafana、NAS"],
  },
  route: {
    short: "發佈你架的服務",
    points: ["名稱.apps.hsulab.net", "入口先檢查登入", "例：Jupyter、模型 API"],
  },
};

export const kindName: Record<NewKind, string> = {
  bookmark: "書籤",
  sso: "單一登入應用",
  route: "自架服務",
};

/** The two ways a 自架服務 is reached, shown on its card and in its 連線 step. */
export const connections = {
  address: {
    name: "直接連線",
    line: "連到實驗室網路或叢集",
  },
  machine: {
    name: "HsuLab Connect",
    line: "機器裝 hsulabd，免公開 IP",
  },
} as const;

/**
 * The 新增應用 picture's one line per choice (for Connect, what the next step asks), and the ⓘ behind it (the mechanism, precisely; the
 * 說明 link goes after it). Plain first, accurate underneath (copy in two layers).
 */
export const stageNotes = {
  bookmark: { line: "只是目錄裡的連結，網址本身不受保護。" },
  sso: { line: "服務自己向 HsuLab 確認身分，不經入口。" },
  "route-address": {
    line: "服務要能從實驗室內網連到。",
    info: "入口直接連到你填的位址：管理員核准網段裡的機器，或叢集內的服務。",
  },
  "route-machine": {
    line: "下一步選機器；還沒安裝 Connect 的機器，可以當場加入。",
    info: "在哪都能用，不必開連入埠：機器上的 hsulabd 主動連出到中繼，入口經這條連線送出請求。入口能直接連到機器時，「自動」會改走直連。",
  },
} as const;

/** Connect's paths, for the 路徑 choice. */
export const paths = {
  AUTO: { name: "自動", line: "能直連就直連" },
  DIRECT: { name: "只用直連", line: "入口直接連到機器" },
  TUNNEL: { name: "只經中繼", line: "一律經 relay.hsulab.net" },
} as const;

/** 授權這台電腦: the second step after a CLI sign-in. */
export const authorizeComputer = {
  title: "授權這台電腦",
  lead: "讓這台電腦也能管理你的 Connect 機器。",
  info: "登入只證明你是誰。Connect 的機器只接受你核准過的裝置所簽署的變更，入口無法代替你核准。每台電腦只需要做一次。",
  steps: ["登入帳號", "授權這台電腦"],
} as const;

/**
 * 說明 (2026-12-07): only what the 新增應用 dialog does not already say. The picker shows what
 * each kind and connection is; 說明 answers the two questions it leaves open: which kind to pick,
 * and what 直接連線 can reach. One line each, the reasoning behind ⓘ, the rest in the docs.
 */
export type HelpSection = {
  id: "choose" | "reach";
  title: string;
  line: string;
  info: string;
  doc: DocTarget;
};

export const help: HelpSection[] = [
  {
    id: "choose",
    title: "選哪一種",
    line: "服務自己支援 OIDC 或 SAML，選單一登入應用；不支援，選自架服務。",
    info: "自架服務的入口會先要求 HsuLab 登入，服務本身不必支援任何登入協定。兩種都行時，自架服務還能限角色、開放外部人員。",
    doc: { topic: "app-kinds" },
  },
  {
    id: "reach",
    title: "開放的範圍",
    line: "直接連線連得到網段裡任何連接埠；Connect 只連得到機器開放的服務。",
    info: "直接連線不經機器同意：能新增自架服務的人，都能開放核准網段裡的任何機器。機器上有不該公開的管理介面時，改用 Connect。",
    doc: { topic: "app-kinds", section: "direct-reach" },
  },
];
