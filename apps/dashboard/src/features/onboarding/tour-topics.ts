import type { Reveal, TourStep, TourTopic } from "./tour-plan";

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

/** On phones the lab services and admin pages live in a sheet behind one tab. */
const servicesSheet: Reveal = { click: "nav-services", dismiss: "sheet-close" };
/** The tab's own label: admins see 管理, members 服務. */
const tabName = ({ admin }: TourFacts) => (admin ? "管理" : "服務");

const servicesTab: Step = {
  anchor: "nav-services",
  tap: true,
  title: "實驗室服務",
  body: (facts) => `應用目錄和應用路由收在「${tabName(facts)}」分頁裡。`,
  action: "點它，選單會從下方展開。",
};

function ingressCopy({ suffixes }: TourFacts) {
  if (!suffixes)
    return "內網／VPN 只有在實驗室網路裡，或連上 VPN 時打得開；公開網路（WAN）的，在校外也能直接連。\n\n兩種都可以要求先登入。";
  if (suffixes.internal === suffixes.wan)
    return `兩種的網址都是「名稱.${suffixes.wan}」。內網／VPN 只在實驗室網路或 VPN 裡打得開，公開網路（WAN）的在校外也能連。\n\n兩種都可以要求先登入。`;
  return `內網／VPN 的網址是「名稱.${suffixes.internal}」，只在實驗室網路或連上 VPN 時打得開。\n\n公開網路（WAN）的是「名稱.${suffixes.wan}」，在校外也能連。兩種都可以要求先登入。`;
}

const appsSteps: Step[] = [
  {
    path: "/apps",
    anchor: "apps-search",
    title: "找應用",
    body: "輸入名稱或用途的關鍵字，清單會跟著篩選。",
  },
  {
    path: "/apps",
    anchor: "app-favorite",
    title: "收藏常用的",
    body: "收藏的應用會固定排在最前面。",
    action: "按星號收藏，再按一次取消。",
  },
  {
    path: "/apps",
    anchor: "apps-recent",
    title: "最近使用",
    body: "打開後，最近開過的應用會排在收藏後面。",
    action: "用不到就關掉，只是把這一區藏起來。",
  },
];

const directorySteps: Step[] = [
  {
    path: "/admin/apps",
    anchor: "apps-new",
    title: "登記新的服務",
    body: "書籤、單一登入的應用和路由都從這裡新增，類別共用。",
    action: "按「新增」，先選要加哪一種。",
  },
  {
    path: "/admin/apps/new",
    exitTo: "/admin/apps",
    anchor: "app-new-type",
    title: "選一種",
    body: "服務支援 OIDC 或 SAML，選單一登入應用，大家就用 HsuLab 帳號登入它。\n\n服務自己沒有登入功能，選路由，幫它取個網址，由入口先擋一層登入。只想放個連結，選書籤。",
    action: "這裡只是看看，不會建立任何東西。",
  },
  {
    path: "/admin/apps",
    anchor: ["apps-first", "apps-directory"],
    title: "每一項都有標示",
    body: "名稱旁標著書籤、單一登入或路由。點開單一登入的應用，「SSO 設定與憑證」裡有 Client ID、Secret 和回呼網址。",
    action: "把它們貼進服務的設定，就接上了。",
  },
];

const routeSteps: Step[] = [
  {
    path: "/admin/routes",
    anchor: "routes-new",
    title: "新增路由",
    body: "依序填網址、要轉到哪個服務、誰可以開。",
    action: "從這裡開始。",
  },
  {
    path: "/admin/routes/new",
    exitTo: "/admin/routes",
    anchor: "route-host",
    title: "網址",
    body: "後面的網域會跟著入口方式切換。",
    action: "取個短名稱，例如 notebook。",
  },
  {
    path: "/admin/routes/new",
    exitTo: "/admin/routes",
    anchor: "route-ingress",
    title: "內網，還是對外",
    body: ingressCopy,
  },
  {
    path: "/admin/routes",
    anchor: "routes-apply",
    title: "儲存就生效",
    body: "新增或修改的路由儲存後立即生效，這一列顯示閘道是否都已載入。",
    action: "改錯了，10 秒內可以在路由頁按「復原」。",
  },
];

const mailboxSteps: Step[] = [
  {
    path: "/mailbox",
    anchor: ["mailbox-folders", "mailbox-toolbar"],
    title: "切換信箱",
    body: "選一個信箱或資料夾，也可以只看未讀。",
  },
  {
    path: "/mailbox",
    anchor: "mailbox-list",
    title: "讀信",
    body: "標成已讀、封存這些動作在信件上方。",
    action: "點開信件就能讀。",
  },
];

const securitySteps: Step[] = [
  {
    path: "/security",
    anchor: "security-passkey",
    title: "Passkey",
    body: "用指紋、臉部辨識或裝置密碼登入，不必等驗證碼信。",
    action: "常用的每台裝置各加一把。",
  },
  {
    path: "/security",
    anchor: "security-authenticator",
    title: "驗證器與復原碼",
    body: "用 email、GitHub 或 Discord 登入時，會再要驗證器 App 上的 6 位數代碼；用 Passkey 登入就不用。",
    action: "設定時會拿到一組復原碼，手機不見時靠它登入，記得存好。",
  },
  {
    path: "/security",
    anchor: "security-linked",
    title: "連結的帳號",
    body: "連結 GitHub 或 Discord 後，就能用它們登入。",
    action: ({ github }) =>
      github?.invites
        ? `連結 GitHub 後會收到 ${github.organization} 組織的邀請，記得到 GitHub 按接受。`
        : "",
  },
  {
    path: "/security",
    anchor: "security-sessions",
    title: "登入中的裝置",
    body: "每個登入著你帳號的瀏覽器都列在這裡。",
    action: "看到不認得的，就把它登出。",
  },
];

const nasSteps: Step[] = [
  {
    path: "/account",
    anchor: "account-nas",
    tap: true,
    title: "NAS 帳號",
    body: "實驗室的共享儲存空間。",
    action: "點這一列進去。",
  },
  {
    path: "/account/nas",
    anchor: "nas-account",
    title: "網頁版",
    body: "網頁版直接用 HsuLab 帳號開，不用另一組密碼。",
  },
  {
    path: "/account/nas",
    anchor: "nas-connect",
    title: "在電腦上掛載",
    body: "想在檔案總管或 Finder 裡用，要在實驗室網路裡，或連上 VPN。",
    action: "先選作業系統，再照著填位址和使用者名稱。",
  },
  {
    path: "/account/nas",
    anchor: "nas-password",
    title: "SMB 密碼",
    body: "掛載用的密碼和 HsuLab 登入分開。產生過的密碼，之後用 Passkey 驗證就能再看一次。",
    action: "在這裡產生或更換。",
  },
];

export const tourTopics: Topic[] = [
  {
    id: "apps",
    label: "我的應用",
    summary: "開啟、搜尋、收藏常用的應用",
    desktop: [
      {
        anchor: "nav-apps",
        tap: true,
        title: "應用列表",
        body: "實驗室裡你能用的服務都列在這裡。",
        action: "點卡片就會開啟。",
      },
      ...appsSteps,
    ],
    mobile: [
      {
        anchor: "nav-apps",
        tap: true,
        title: "應用列表",
        body: "下方的「應用」分頁就是應用列表，你能用的服務都在這裡。",
        action: "點卡片就會開啟。",
      },
      ...appsSteps,
    ],
  },
  {
    id: "services",
    label: "應用目錄",
    summary: "登記自己架的服務，接上 HsuLab 登入",
    needs: "services",
    desktop: [
      {
        anchor: "nav-admin-apps",
        tap: true,
        title: "打開應用目錄",
        body: ({ admin }) =>
          admin
            ? "實驗室的應用都在這裡登記和設定。你是管理員，看得到每個人建立的應用。"
            : "你架的服務在這裡登記，接上 HsuLab 帳號登入。這裡只列出你建立的應用。",
      },
      ...directorySteps,
    ],
    mobile: [
      servicesTab,
      {
        anchor: "sheet-admin-apps",
        frame: "sheet",
        reveal: servicesSheet,
        tap: true,
        title: "打開應用目錄",
        body: ({ admin }) =>
          admin ? "實驗室的應用都在這裡登記。" : "你架的服務在這裡登記，只會列出你建立的。",
        action: "點「應用目錄」進去。",
      },
      ...directorySteps,
    ],
  },
  {
    id: "routes",
    label: "應用路由",
    summary: "幫服務取網址、選內網或對外，再套用",
    needs: "services",
    desktop: [
      {
        anchor: "nav-admin-routes",
        tap: true,
        title: "打開應用路由",
        body: "幫實驗室的服務取一個網址，決定誰能開。服務本身沒有登入功能的，也能在前面加上 HsuLab 登入。",
      },
      ...routeSteps,
    ],
    mobile: [
      servicesTab,
      {
        anchor: "sheet-admin-routes",
        frame: "sheet",
        reveal: servicesSheet,
        tap: true,
        title: "打開應用路由",
        body: "幫服務取網址，決定誰能開。",
        action: "點「應用路由」進去。",
      },
      ...routeSteps,
    ],
  },
  {
    id: "mailbox",
    label: "收件匣",
    summary: "讀實驗室信箱的信",
    needs: "mailbox",
    desktop: [
      {
        anchor: "nav-mailbox",
        tap: true,
        title: "打開收件匣",
        body: "你有權限的實驗室信箱，信都集中在這裡。",
      },
      ...mailboxSteps,
    ],
    mobile: [
      {
        anchor: "nav-mailbox",
        tap: true,
        title: "打開收件匣",
        body: "實驗室信箱的信在「信箱」分頁。",
        action: "點它進去。",
      },
      ...mailboxSteps,
    ],
  },
  {
    id: "security",
    label: "帳號安全",
    summary: "Passkey、驗證器、連結帳號與登入裝置",
    desktop: [
      {
        anchor: "nav-security",
        tap: true,
        title: "打開帳號安全",
        body: "登入方式和登入中的裝置，都在這裡管理。",
      },
      ...securitySteps,
    ],
    mobile: [
      {
        anchor: "nav-security",
        tap: true,
        title: "打開帳號安全",
        body: "登入方式和登入中的裝置在「安全」分頁。",
        action: "點它進去。",
      },
      ...securitySteps,
    ],
  },
  {
    id: "nas",
    label: "NAS",
    summary: "用網頁開，或在電腦上掛載",
    needs: "nas",
    desktop: [
      {
        anchor: "nav-account",
        tap: true,
        title: "我的帳號",
        body: "NAS 帳號收在「我的帳號」裡。",
        action: "點它進去。",
      },
      ...nasSteps,
    ],
    mobile: [
      {
        anchor: "nav-account",
        tap: true,
        title: "我的帳號",
        body: "NAS 帳號收在「帳號」分頁裡。",
        action: "點它進去。",
      },
      ...nasSteps,
    ],
  },
  {
    id: "admin",
    label: "管理",
    summary: "帳號與角色、信箱、系統",
    needs: "admin",
    desktop: [
      {
        anchor: "nav-admin-users",
        title: "帳號與角色",
        body: "新增成員、調整角色或停用帳號。角色決定每個人在入口看得到、開得了哪些應用。",
      },
      {
        anchor: "nav-admin-mailboxes",
        title: "信箱管理",
        body: "建立實驗室信箱，指定誰可以讀。",
      },
      {
        anchor: "nav-admin-system",
        title: "系統",
        body: "同步、服務狀態和稽核紀錄都在這裡。",
        action: "出問題時，先從這裡看。",
      },
    ],
    mobile: [
      {
        ...servicesTab,
        title: "打開管理選單",
        body: "管理頁面也收在「管理」分頁裡。",
      },
      {
        anchor: "sheet-admin",
        frame: "sheet",
        reveal: servicesSheet,
        title: "管理頁面",
        body: "帳號與角色、信箱管理和系統都在這一區。",
        action: "出問題時，先看「系統」。",
      },
    ],
  },
];

/** Shown last when the whole tour runs: where to find it again. */
const againStep: Step = {
  anchor: "tour-entry",
  title: "想再看一次",
  body: "導覽收在帳號選單裡，可以從頭看，或只選一個單元。",
};
export const closingTopic: TourTopic<"again" | TopicId, TourNeed, TourFacts> = {
  id: "again",
  label: "使用導覽",
  summary: "",
  desktop: [againStep],
  mobile: [againStep],
};
