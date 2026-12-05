import type { DiagramEdge, DiagramNode, DiagramPhase } from "@/features/app-kinds/diagram";

/** A diagram drawn with the shared `Diagram` (320 wide, both themes, still under reduced motion). */
export type DiagramSpec = {
  label: string;
  height: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  phases: DiagramPhase[];
};

/** 存取保護: what the gateway does for each kind of visitor. */
export const accessModes: DiagramSpec = {
  label: "存取保護如何處理不同的訪客",
  height: 160,
  nodes: [
    { id: "v", x: 36, y: 40, width: 60, label: "訪客" },
    { id: "g", x: 156, y: 40, width: 88, label: "入口", sub: "存取保護", tone: "accent" },
    { id: "r", x: 276, y: 40, width: 80, label: "你的服務" },
    { id: "p", x: 96, y: 128, width: 96, label: "HsuLab 登入", sub: "成員", tone: "muted" },
    { id: "e", x: 224, y: 128, width: 96, label: "Email 驗證碼", sub: "外部人員", tone: "muted" },
  ],
  edges: [
    { id: "in", from: "v", to: "g" },
    { id: "out", from: "g", to: "r" },
    { id: "member", from: "g", to: "p", dashed: true },
    { id: "guest", from: "g", to: "e", dashed: true },
  ],
  phases: [
    { path: ["in", "out"], nodes: ["r"], note: "免登入：入口直接轉給服務，任何人都能開啟。" },
    {
      path: ["in", "member"],
      nodes: ["p"],
      note: "需要登入：沒登入的成員先到 HsuLab 登入，再回到應用；可以限定角色。",
    },
    {
      path: ["in", "guest"],
      nodes: ["e"],
      note: "外部人員：用 Email 收到的驗證碼或登入連結進來，只限允許的信箱。",
    },
    {
      path: ["in", "out"],
      nodes: ["g"],
      blocked: "out",
      note: "不在允許範圍的人在入口就被擋下，服務收不到請求。",
    },
  ],
};

/** 單一登入應用 over OIDC: the redirects and the back-channel exchange. */
export const ssoFlow: DiagramSpec = {
  label: "單一登入應用的登入流程（OIDC）",
  height: 120,
  nodes: [
    { id: "u", x: 36, y: 60, width: 60, label: "你" },
    { id: "s", x: 150, y: 60, width: 92, label: "應用", sub: "OIDC client" },
    { id: "h", x: 276, y: 60, width: 80, label: "HsuLab", sub: "Portal", tone: "accent" },
  ],
  edges: [
    { id: "open", from: "u", to: "s", label: "開啟" },
    { id: "auth", from: "s", to: "h", bend: -26, label: "轉去登入" },
    { id: "code", from: "h", to: "s", bend: 26, label: "帶回授權碼" },
    { id: "token", from: "s", to: "h", dashed: true, label: "換 ID token" },
  ],
  phases: [
    { path: ["open"], nodes: ["s"], note: "你打開應用，應用發現你還沒登入。" },
    {
      path: ["auth"],
      nodes: ["h"],
      note: "應用把你轉到 HsuLab 登入（授權請求，帶 PKCE）。已登入就不必再輸入。",
    },
    { path: ["code"], nodes: ["s"], note: "登入後，HsuLab 帶著一次性的授權碼回到應用的回呼網址。" },
    {
      path: ["token"],
      nodes: ["s"],
      note: "應用在後端用授權碼換 ID token，得知你是誰、有哪些角色，再決定讓不讓你進去。",
    },
  ],
};

/** 兩種權杖: which door each one opens. */
export const tokenKinds: DiagramSpec = {
  label: "API 權杖與路由存取權杖的差別",
  height: 150,
  nodes: [
    { id: "s1", x: 40, y: 32, width: 64, label: "腳本", sub: "hsp_…" },
    { id: "api", x: 268, y: 32, width: 92, label: "Portal API", tone: "accent" },
    { id: "s2", x: 40, y: 118, width: 64, label: "工具", sub: "hsl_…" },
    { id: "g", x: 156, y: 118, width: 72, label: "入口", tone: "accent" },
    { id: "r", x: 268, y: 118, width: 92, label: "自架服務" },
  ],
  edges: [
    { id: "a", from: "s1", to: "api", label: "以你的身分、限定範圍" },
    { id: "b1", from: "s2", to: "g" },
    { id: "b2", from: "g", to: "r", label: "換成身分標頭" },
  ],
  phases: [
    {
      path: ["a"],
      nodes: ["api"],
      note: "API 權杖（hsp_）：以你的身分呼叫 Portal 的 API，例如讀取應用、寄送通知，只限建立時勾選的範圍。",
    },
    {
      path: ["b1", "b2"],
      nodes: ["r"],
      note: "路由存取權杖（hsl_）：讓工具通過入口，使用某個自架服務。入口拿掉權杖，改附上身分給服務。",
    },
  ],
};

/** Where a notification goes: inbox always, push and email by the person's settings. */
export const notifyFlow: DiagramSpec = {
  label: "通知送到哪裡",
  height: 160,
  nodes: [
    { id: "ev", x: 40, y: 80, width: 64, label: "事件" },
    { id: "n", x: 150, y: 80, width: 80, label: "通知", tone: "accent" },
    { id: "in", x: 272, y: 26, width: 80, label: "收件匣", sub: "一定會有" },
    { id: "push", x: 272, y: 80, width: 80, label: "推播", sub: "依設定" },
    { id: "mail", x: 272, y: 134, width: 80, label: "Email", sub: "自己開啟", tone: "muted" },
  ],
  edges: [
    { id: "e", from: "ev", to: "n" },
    { id: "i", from: "n", to: "in" },
    { id: "p", from: "n", to: "push" },
    { id: "m", from: "n", to: "mail", dashed: true },
  ],
  phases: [
    { path: ["e", "i"], nodes: ["in"], note: "每則通知都會進收件匣，保留 30 天。" },
    { path: ["e", "p"], nodes: ["push"], note: "推播送到你開啟推播的裝置；勿擾時段只延後推播。" },
    { path: ["e", "m"], nodes: ["mail"], note: "Email 預設關閉，在通知設定裡逐類開啟。" },
  ],
};

/** How hsulabd reaches the relay: QUIC first, TCP alongside, WebSocket last. */
export const connectTransports: DiagramSpec = {
  label: "hsulabd 連到中繼的三種方式",
  height: 180,
  nodes: [
    { id: "m", x: 52, y: 90, width: 88, label: "你的機器", sub: "hsulabd" },
    { id: "r", x: 268, y: 90, width: 104, label: "中繼", sub: "relay.hsulab.net", tone: "accent" },
  ],
  edges: [
    { id: "quic", from: "m", to: "r", bend: -80, label: "QUIC · UDP 443" },
    { id: "tcp", from: "m", to: "r", label: "TLS · TCP 443" },
    { id: "ws", from: "m", to: "r", bend: 80, dashed: true, label: "WebSocket" },
  ],
  phases: [
    { path: ["quic"], nodes: ["r"], note: "先試 QUIC（UDP 443）：握手快，串流互不阻塞。" },
    {
      path: ["quic", "tcp"],
      nodes: ["r"],
      blocked: "quic",
      note: "300 毫秒內 QUIC 沒回應（例如網路擋 UDP），同時試 TCP 443，先連上的勝出。",
    },
    { path: ["ws"], nodes: ["r"], note: "兩者都不通時，才改用 WebSocket（wss）。" },
  ],
};
