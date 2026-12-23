import type { TourDef } from "./model";

/*
 * The tours (2026-12-06): each walks one real task, ending when the task is done. IDs are fixed;
 * documentation pages and empty states start them by id (`startTour`, `<TourLink>`, `?tour=`).
 */

export const tourIds = [
  "app.add",
  "app.add-connect",
  "connect.add-machine",
  "connect.share",
  "guest.invite",
  "announce.post",
] as const;
export type TourId = (typeof tourIds)[number];

export const isTourId = (value: string): value is TourId =>
  (tourIds as readonly string[]).includes(value);

const services = ({ roles }: { roles: readonly string[] }) =>
  roles.includes("admin") || roles.includes("member");

const entryPage = /^\/services\/apps\/a\/[^/]+(?:\/[^/]+)?$/;

export const tours: readonly TourDef<TourId>[] = [
  {
    id: "app.add",
    title: "新增一個應用",
    summary: "書籤、單一登入或自架服務",
    start: "/services/apps",
    available: services,
    steps: [
      {
        anchor: "apps-new",
        title: "按「新增」",
        until: { kind: "path", match: "/services/apps/new" },
      },
      {
        anchor: "app-new-next",
        title: "選種類",
        body: "選書籤、單一登入或自架服務，再按下一步。",
        until: { kind: "path", match: /^\/services\/apps\/new\/[a-z]+$/ },
      },
      {
        anchor: "app-form-submit",
        title: "照步驟填寫",
        form: true,
        body: "填好每一步，最後按建立。",
        until: { kind: "path", match: entryPage },
      },
      {
        anchor: "section-pages",
        title: "這是它的頁面",
        body: "在這裡啟用，也在這裡改設定與存取。",
        until: { kind: "next" },
      },
    ],
  },
  {
    id: "app.add-connect",
    title: "用 Connect 開放服務",
    summary: "把你機器上的服務變成網址",
    start: "/services/apps/new",
    available: services,
    steps: [
      {
        anchor: "app-new-via",
        title: "選 Connect",
        body: "服務在你的機器上，經 Connect 連回來。",
        until: { kind: "visible", anchor: "app-new-via-machine" },
      },
      {
        anchor: "app-new-next",
        title: "按「下一步」",
        until: { kind: "path", match: "/services/apps/new/route" },
      },
      {
        anchor: "app-form-submit",
        title: "照步驟填寫",
        form: true,
        body: "先選機器與服務，或輸入連接埠。按建立後，照畫面用 Passkey 允許。",
        until: { kind: "path", match: entryPage },
      },
      {
        anchor: "section-pages",
        title: "開好了",
        body: "網址立即生效，存取在這裡調整。",
        until: { kind: "next" },
      },
    ],
  },
  {
    id: "connect.add-machine",
    title: "加入一台機器",
    summary: "讓機器加入 HsuLab Connect",
    start: "/connect",
    available: services,
    steps: [
      {
        anchor: "connect-add",
        title: "按「加入機器」",
        until: { kind: "path", match: "/connect/add" },
      },
      {
        anchor: "enroll-ways",
        title: "選加入方式",
        body: "通常選「在機器上」；有 SSH 也能從電腦加入。",
        until: { kind: "next" },
      },
      {
        anchor: "enroll-panel",
        title: "照著做",
        body: "在機器上：安裝、執行指令、輸入代碼。從電腦：安裝、執行指令、照指示登入。",
        until: { kind: "next" },
      },
      {
        anchor: "ceremony-action",
        title: "核准加入",
        body: "用 Passkey 確認，回到終端機輸入 y，再決定誰可以連線。",
        // Only the code path shows it; the tour moves here when it appears.
        optional: true,
        until: { kind: "path", match: /^\/connect\/m\// },
      },
    ],
  },
  {
    id: "connect.share",
    title: "分享機器給同學",
    summary: "讓同學用你的服務或 SSH 登入",
    start: "/connect",
    available: services,
    steps: [
      {
        anchor: "connect-machine",
        title: "選一台機器",
        until: { kind: "path", match: /^\/connect\/m\/[^/]+/ },
      },
      {
        anchor: "tab-access",
        title: "打開「分享」",
        until: { kind: "path", match: /^\/connect\/m\/[^/]+\/access$/ },
      },
      {
        anchor: "machine-share",
        title: "按「分享」",
        until: { kind: "visible", anchor: "share-sheet" },
      },
      {
        anchor: "share-sheet",
        title: "選對象與權限",
        body: "選人和可以使用什麼，按「繼續」後用 Passkey 確認。",
        until: { kind: "gone" },
      },
    ],
  },
  {
    id: "guest.invite",
    title: "邀請外部人員",
    summary: "讓沒有帳號的人用 email 開啟你的服務",
    start: "/services/apps",
    available: services,
    steps: [
      {
        // Only 自架服務 have external people; with none, the whole list.
        anchor: ["app-route-row", "apps-directory"],
        title: "打開一個自架服務",
        until: { kind: "path", match: /^\/services\/apps\/a\// },
      },
      {
        anchor: "tab-access",
        title: "打開「存取」",
        until: { kind: "path", match: /^\/services\/apps\/a\/[^/]+\/access$/ },
      },
      {
        anchor: "access-externals",
        title: "打開「外部人員」",
        until: { kind: "path", match: /\/access\/externals$/ },
      },
      {
        anchor: "externals-guests",
        title: "打開「訪客名單」",
        until: { kind: "path", match: /\/access\/guests$/ },
      },
      {
        anchor: "externals-add",
        title: "按「新增或邀請」",
        until: { kind: "visible", anchor: "externals-sheet" },
      },
      {
        anchor: "externals-sheet",
        title: "填 email，按邀請",
        body: "對方收信後用 email 驗證碼開啟。",
        until: { kind: "gone" },
      },
    ],
  },
  {
    // Hook for 公告 (announcements): unavailable until the feature is on main; its anchors are
    // then `announce-new` (the 新增公告 button) and `announce-sheet` (the editor).
    id: "announce.post",
    title: "發公告",
    summary: "通知全實驗室",
    start: "/admin",
    available: () => false,
    steps: [
      {
        anchor: "announce-new",
        title: "按「新增公告」",
        until: { kind: "visible", anchor: "announce-sheet" },
      },
      { anchor: "announce-sheet", title: "寫好後發布", until: { kind: "gone" } },
    ],
  },
];

export const tourById = (id: string) => tours.find((tour) => tour.id === id);
