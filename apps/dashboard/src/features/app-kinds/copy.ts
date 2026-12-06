/**
 * The words of 新增應用 and its 說明 dialog, in one place. docs/APP-KINDS.md is the long form
 * for people reading the repository: change both together. The picker tells the kinds apart in
 * a few words; the 說明 dialog explains them. They never repeat each other's sentences.
 */
import type { NewKind } from "@/features/catalog/views";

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
 * The 新增應用 picture's one line per choice, and the ⓘ behind it (the mechanism, precisely; the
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
    line: "在哪都能用：機器主動連到中繼，不必開連入埠。",
    info: "機器上的 hsulabd 連出到中繼，入口經這條連線送出請求。入口能直接連到機器時，「自動」會改走直連。",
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

export type HelpSection = {
  id: "kinds" | "connections" | "paths" | "enroll" | "signing";
  title: string;
  paragraphs: string[];
};

/** 說明: the dialog's sections, in order; each has its own diagram. */
export const help: HelpSection[] = [
  {
    id: "kinds",
    title: "三種應用",
    paragraphs: [
      "書籤只是應用目錄裡的連結：它決定誰看得到，但知道網址的人仍然能直接開啟。",
      "單一登入應用是已經架好的服務，透過 OIDC 或 SAML 改用 HsuLab 帳號登入，由服務自己檢查。",
      "自架服務用 名稱.apps.hsulab.net 開放。網址前面有 HsuLab 的入口，可以加上存取保護：免登入、需要登入或限角色，也能開放外部人員。服務不必自己實作登入。",
    ],
  },
  {
    id: "connections",
    title: "直接連線與 HsuLab Connect",
    paragraphs: [
      "直接連線：服務在實驗室網路上或叢集內，入口直接連到它的位址與連接埠。機器上不必安裝任何東西；IP 須在核准的網段內，叢集內服務則填名稱（服務.命名空間.svc）。",
      "HsuLab Connect：機器上的 hsulabd 主動連到 HsuLab，入口經由這條連線送出請求。不需要公開 IP，也不必修改防火牆。",
    ],
  },
  {
    id: "paths",
    title: "Connect 的兩條路",
    paragraphs: [
      "直連：入口能直接連到機器時（例如同一個網路），請求直接過去，最快。",
      "經中繼：連不到時，經由 relay.hsulab.net 轉送。預設的「自動」會先試直連，不行就改走中繼。",
    ],
  },
  {
    id: "enroll",
    title: "加入機器",
    paragraphs: [
      "在電腦上執行 hsulab machine add --ssh user@host，或在機器上執行 hsulab machine add 取得代碼。",
      "頁面會顯示要求加入的機器與它的金鑰指紋。確認後簽署，機器就只接受你簽署的設定，並在幾秒內上線。",
    ],
  },
  {
    id: "signing",
    title: "為什麼登入後還要簽署",
    paragraphs: [
      "第一次在一台電腦上使用 hsulab，會有兩步：先「登入帳號」證明你是誰，再「授權這台電腦」把它的金鑰加入你的簽署裝置。",
      "Connect 的機器只接受你核准過的裝置所簽署的變更。HsuLab 的入口不能代替你核准，所以即使入口被入侵，也無法冒用你改變機器的設定。",
      "每台電腦只需要授權一次。之後的變更不再詢問，但每次簽署都會通知你，也可以在帳號安全 › Passkey 移除這台電腦。",
    ],
  },
];
