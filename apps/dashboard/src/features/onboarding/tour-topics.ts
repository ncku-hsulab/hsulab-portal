import type { TourStep, TourTopic } from "./tour-plan";

/** What a topic or step needs beyond a signed-in account. */
export type TourNeed = "services" | "admin" | "mailbox" | "nas";

/** Facts the copy states; read from the server, never guessed. */
export type TourFacts = {
  admin: boolean;
  suffixes: { wan: string; internal: string } | null;
  github: { organization: string; invites: boolean } | null;
};

export type TopicId = "apps" | "services" | "routes" | "mailbox" | "security" | "nas" | "admin";
type Topic = TourTopic<TopicId, TourNeed, TourFacts>;
type Step = TourStep<TourNeed, TourFacts>;

function ingressCopy({ suffixes }: TourFacts) {
  if (!suffixes)
    return "內網／VPN 的網址只在實驗室網路或 VPN 內打得開；外部可訪問的網址，校外也能直接連。\n\n誰可以開啟另外設定，兩種都能要求登入。";
  if (suffixes.internal === suffixes.wan)
    return `兩種入口的網址都是「名稱.${suffixes.wan}」。內網／VPN 只在實驗室網路或 VPN 內打得開；外部可訪問的，校外也能直接連。\n\n誰可以開啟另外設定，兩種都能要求登入。`;
  return `內網／VPN 的網址是「名稱.${suffixes.internal}」，只在實驗室網路或連上 VPN 時打得開。\n\n外部可訪問的是「名稱.${suffixes.wan}」，校外也能直接連。誰可以開啟另外設定，兩種都能要求登入。`;
}

export const tourTopics: Topic[] = [
  {
    id: "apps",
    label: "我的應用",
    summary: "開啟應用、收藏與搜尋",
    steps: [
      {
        anchor: "nav-apps",
        title: "應用列表",
        body: "你能用的實驗室應用都在這裡，點一下就會開啟。",
      },
      {
        path: "/apps",
        anchor: "apps-search",
        title: "搜尋",
        body: "輸入名稱或用途，清單會跟著篩選。應用多的時候，比一個個找快。",
      },
      {
        path: "/apps",
        anchor: "app-favorite",
        title: "收藏",
        body: "按星號把常用的應用固定在最上方，再按一次就取消。",
      },
      {
        path: "/apps",
        anchor: "apps-recent",
        title: "最近使用",
        body: "開啟後，最近開過的應用會排在收藏下面。用不到可以關掉，只是隱藏這一區。",
      },
    ],
  },
  {
    id: "services",
    label: "應用目錄",
    summary: "登記自己的服務，設定單一登入",
    needs: "services",
    steps: [
      {
        anchor: "nav-admin-apps",
        only: "desktop",
        title: "應用目錄",
        body: ({ admin }) =>
          admin
            ? "實驗室的應用都在這裡登記和設定。你是管理員，可以看到每個人建立的應用。"
            : "自己架設的服務在這裡登記和設定。這裡只會列出你建立的應用。",
      },
      {
        anchor: "nav-services",
        only: "mobile",
        title: "應用目錄與路由",
        body: "應用目錄和應用路由都收在這個分頁裡。",
      },
      {
        path: "/admin/apps",
        anchor: "apps-new",
        title: "新增應用",
        body: "從這裡登記新的應用。建立後會先存成未啟用的草稿，確認設定沒問題再啟用。",
      },
      {
        path: "/admin/apps/new",
        exitTo: "/admin/apps",
        anchor: "app-new-type",
        title: "選擇接入方式",
        body: "支援 OIDC 或 SAML 的服務選單一登入，成員就能用 HsuLab 帳號登入。\n\n只放連結選書籤；服務本身不會登入，選前置驗證。\n\n這裡只是展示，不會建立任何東西。",
      },
      {
        path: "/admin/apps",
        anchor: "apps-directory",
        title: "單一登入設定",
        body: "建立後點開應用，「SSO 設定與憑證」裡有 Client\u00a0ID、Secret 和回呼網址，照著填進服務的設定就能接上。",
      },
    ],
  },
  {
    id: "routes",
    label: "應用路由",
    summary: "幫服務取網址，選內網或對外，再發布",
    needs: "services",
    steps: [
      {
        anchor: "nav-admin-routes",
        only: "desktop",
        title: "應用路由",
        body: "幫實驗室裡的服務取一個網址，並決定誰能開啟。服務本身沒有登入功能，也能在前面加上 HsuLab 登入。",
      },
      {
        path: "/admin/routes",
        anchor: "routes-new",
        title: "新增路由",
        body: "按這裡開始，分幾步填完：網址、目的服務、誰可以開啟。",
      },
      {
        path: "/admin/routes/new",
        exitTo: "/admin/routes",
        anchor: "route-host",
        title: "網址",
        body: "取一個簡短的名稱，例如 notebook。後面的網域會依入口方式自動切換。",
      },
      {
        path: "/admin/routes/new",
        exitTo: "/admin/routes",
        anchor: "route-ingress",
        title: "內網或對外",
        body: ingressCopy,
      },
      {
        path: "/admin/routes",
        anchor: "routes-apply",
        title: "套用後才生效",
        body: "新增或修改的路由會先存起來，這一列會顯示還沒生效的變更。確認無誤後按「套用」，才會正式發布。",
      },
    ],
  },
  {
    id: "mailbox",
    label: "收件匣",
    summary: "閱讀實驗室信箱的信件",
    needs: "mailbox",
    steps: [
      {
        anchor: "nav-mailbox",
        title: "收件匣",
        body: "你有權限的實驗室信箱，信件都集中在這裡。",
      },
      {
        path: "/mailbox",
        anchor: ["mailbox-folders", "mailbox-toolbar"],
        title: "切換信箱",
        body: "可以只看某個信箱或資料夾，也可以只看未讀。",
      },
      {
        path: "/mailbox",
        anchor: "mailbox-list",
        title: "閱讀與整理",
        body: "點開信件就能閱讀，已讀、封存等操作在信件上方。",
      },
    ],
  },
  {
    id: "security",
    label: "帳號安全",
    summary: "Passkey、驗證器與連結帳號",
    steps: [
      {
        anchor: "nav-security",
        title: "帳號安全",
        body: "登入方式和已登入的裝置都在這裡管理。",
      },
      {
        path: "/security",
        anchor: "security-passkey",
        title: "Passkey",
        body: "用指紋、臉部辨識或裝置密碼登入，不用等驗證碼信。每台常用的裝置可以各加一把。",
      },
      {
        path: "/security",
        anchor: "security-authenticator",
        title: "驗證器與復原碼",
        body: "用電子郵件或 GitHub、Discord 登入時，會再要求驗證器 App 上的 6 位數代碼；用 Passkey 登入則不需要。\n\n設定時會拿到一組復原碼，手機遺失時靠它登入，請收好。",
      },
      {
        path: "/security",
        anchor: "security-linked",
        title: "連結的帳號",
        body: ({ github }) =>
          github?.invites
            ? `連結 GitHub 或 Discord 後，就能用它們登入。\n\n連結 GitHub 後會收到 ${github.organization} 組織的邀請，記得到 GitHub 接受。`
            : "連結 GitHub 或 Discord 後，就能用它們登入。",
      },
      {
        path: "/security",
        anchor: "security-sessions",
        title: "登入裝置",
        body: "看到不認得的裝置，可以在這裡把它登出。",
      },
    ],
  },
  {
    id: "nas",
    label: "NAS",
    summary: "開啟儲存空間，在電腦上掛載",
    needs: "nas",
    steps: [
      {
        path: "/account/nas",
        anchor: "nas-account",
        title: "NAS 帳號",
        body: "實驗室的共享儲存空間。網頁版直接用 HsuLab 帳號開啟，不需要另外的密碼。",
      },
      {
        path: "/account/nas",
        anchor: "nas-connect",
        title: "在電腦上掛載",
        body: "要在檔案總管或 Finder 裡掛載資料夾，先選你的作業系統，再照著填入位址和使用者名稱。需要在實驗室網路內，或連上 VPN。",
      },
      {
        path: "/account/nas",
        anchor: "nas-password",
        title: "SMB 密碼",
        body: "掛載用的密碼和 HsuLab 登入分開，在這裡設定或更換。設定過的密碼，之後要用 Passkey 驗證才看得到。",
      },
    ],
  },
  {
    id: "admin",
    label: "管理",
    summary: "帳號與角色、信箱、系統",
    needs: "admin",
    steps: [
      {
        anchor: "nav-admin-users",
        only: "desktop",
        title: "帳號與角色",
        body: "新增成員、調整角色或停用帳號。角色決定每個人在入口看得到、開得了哪些應用。",
      },
      {
        anchor: "nav-admin-mailboxes",
        only: "desktop",
        title: "信箱管理",
        body: "建立實驗室信箱，並指定誰可以讀取。",
      },
      {
        anchor: "nav-admin-system",
        only: "desktop",
        title: "系統",
        body: "同步、基礎設施、服務狀態和稽核紀錄都在這裡。出問題時，先從這裡看起。",
      },
      {
        anchor: "nav-services",
        only: "mobile",
        title: "管理",
        body: "帳號與角色、信箱管理和系統設定，跟應用目錄一起收在這個分頁裡。",
      },
    ],
  },
];

/** Shown last when the whole tour runs: where to find it again. */
const againStep: Step = {
  anchor: "tour-entry",
  title: "隨時可以再看",
  body: "導覽和帳號設定清單都在帳號選單裡。想複習某一段，可以只選那個主題。",
};
export const closingTopic: TourTopic<"again" | TopicId, TourNeed, TourFacts> = {
  id: "again",
  label: "導覽",
  summary: "",
  steps: [againStep],
};
