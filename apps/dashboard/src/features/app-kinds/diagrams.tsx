import type { NewKind } from "@/features/catalog/views";
import { Diagram, type DiagramEdge, type DiagramNode, type DiagramPhase } from "./diagram";

type Spec = {
  label: string;
  height: number;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  phases: DiagramPhase[];
};

/** 三種應用: who checks the sign-in, lane by lane. */
const kinds: Spec = {
  label: "三種應用如何處理登入",
  height: 170,
  nodes: [
    { id: "v1", x: 36, y: 30, width: 60, label: "訪客" },
    { id: "b", x: 270, y: 30, width: 100, label: "網站", sub: "書籤" },
    { id: "v2", x: 36, y: 88, width: 60, label: "訪客" },
    { id: "s", x: 160, y: 88, label: "服務", sub: "自己檢查登入", badge: "SSO" },
    { id: "id", x: 280, y: 88, width: 80, label: "HsuLab", sub: "帳號", tone: "muted" },
    { id: "v3", x: 36, y: 146, width: 60, label: "訪客" },
    { id: "g", x: 160, y: 146, label: "入口", sub: "存取保護", tone: "accent" },
    { id: "r", x: 280, y: 146, width: 80, label: "你的服務", sub: "自架服務" },
  ],
  edges: [
    { id: "b1", from: "v1", to: "b", label: "知道網址就能開" },
    { id: "s1", from: "v2", to: "s" },
    { id: "s2", from: "s", to: "id", dashed: true },
    { id: "g1", from: "v3", to: "g" },
    { id: "g2", from: "g", to: "r" },
  ],
  phases: [
    { path: ["b1"], nodes: ["b"], note: "書籤：只決定誰在應用目錄看得到，網址本身不受保護。" },
    {
      path: ["s1", "s2"],
      nodes: ["s"],
      note: "單一登入應用：服務向 HsuLab 確認你是誰，再決定讓不讓你進去。",
    },
    {
      path: ["g1", "g2"],
      nodes: ["g"],
      note: "自架服務：入口先要求登入（需要登入），服務不必自己實作。",
    },
    {
      path: ["g1", "g2"],
      nodes: ["g"],
      blocked: "g2",
      note: "沒登入、或不在允許名單的人，在入口就被擋下。",
    },
  ],
};

/** 直接連線 vs HsuLab Connect: what is installed where, and which way traffic goes. */
const connections: Spec = {
  label: "直接連線與 HsuLab Connect 的差別",
  height: 160,
  nodes: [
    { id: "v", x: 32, y: 80, width: 56, label: "訪客" },
    { id: "g", x: 125, y: 80, width: 84, label: "入口", sub: "HsuLab", tone: "accent" },
    { id: "lab", x: 262, y: 30, width: 108, label: "實驗室伺服器", sub: "不必安裝" },
    { id: "m", x: 262, y: 130, width: 108, label: "你的機器", sub: "hsulabd" },
  ],
  edges: [
    { id: "in", from: "v", to: "g" },
    { id: "direct", from: "g", to: "lab", label: "直接連線" },
    { id: "dial", from: "m", to: "g", dashed: true, bend: 18, label: "主動連出" },
    { id: "connect", from: "g", to: "m", bend: -18 },
  ],
  phases: [
    {
      path: ["in", "direct"],
      nodes: ["lab"],
      note: "直接連線：入口直接連到實驗室網路上的位址與連接埠，機器上不必安裝任何東西。",
    },
    {
      path: ["dial"],
      nodes: ["m"],
      note: "HsuLab Connect：機器上的 hsulabd 先主動連到 HsuLab，所以不需要公開 IP 或改防火牆。",
    },
    {
      path: ["in", "connect"],
      nodes: ["m"],
      note: "訪客的請求經由這條連線，送到機器上的服務。",
    },
  ],
};

/** Connect's two paths, and 自動 switching between them. */
const paths: Spec = {
  label: "HsuLab Connect 的直連與經中繼",
  height: 150,
  nodes: [
    { id: "g", x: 48, y: 50, width: 80, label: "入口", tone: "accent" },
    { id: "m", x: 272, y: 50, width: 88, label: "你的機器", sub: "hsulabd" },
    {
      id: "relay",
      x: 160,
      y: 122,
      width: 112,
      label: "中繼",
      sub: "relay.hsulab.net",
      tone: "muted",
    },
  ],
  edges: [
    { id: "direct", from: "g", to: "m", label: "直連" },
    { id: "up", from: "g", to: "relay", label: "經中繼" },
    { id: "down", from: "relay", to: "m" },
  ],
  phases: [
    {
      path: ["direct"],
      nodes: ["m"],
      note: "直連：入口能直接連到機器時（例如同一個網路），直接過去，最快。",
    },
    {
      path: ["direct"],
      blocked: "direct",
      note: "機器在宿舍或家裡、入口連不到時……",
    },
    {
      path: ["up", "down"],
      nodes: ["relay", "m"],
      note: "……改經 relay.hsulab.net 轉送。預設的「自動」就是這樣選。",
    },
  ],
};

/** 加入機器, in three steps. */
const enroll: Spec = {
  label: "加入機器的步驟",
  height: 70,
  nodes: [
    { id: "pc", x: 40, y: 35, width: 72, label: "你的電腦", sub: "machine add" },
    { id: "m", x: 120, y: 35, width: 64, label: "機器", sub: "要求加入" },
    { id: "you", x: 200, y: 35, width: 72, label: "你", sub: "核對並簽署", tone: "accent" },
    { id: "on", x: 282, y: 35, width: 64, label: "上線", tone: "good" },
  ],
  edges: [
    { id: "e1", from: "pc", to: "m" },
    { id: "e2", from: "m", to: "you" },
    { id: "e3", from: "you", to: "on" },
  ],
  phases: [
    {
      path: ["e1"],
      nodes: ["m"],
      note: "在機器上執行 hsulab connect machine add --code，或在電腦上執行 hsulab connect machine add --ssh user@host。",
    },
    {
      path: ["e2"],
      nodes: ["you"],
      note: "頁面顯示要求加入的機器與金鑰指紋，你核對後簽署。",
    },
    {
      path: ["e3"],
      nodes: ["on"],
      note: "機器從此只接受你簽署的設定，幾秒內上線，可以選作自架服務的目的。",
    },
  ],
};

/** Why a second 簽署 follows the CLI sign-in. */
const signing: Spec = {
  label: "登入帳號與授權這台電腦的差別",
  height: 160,
  nodes: [
    { id: "pc", x: 52, y: 32, width: 88, label: "這台電腦", sub: "hsulab" },
    { id: "acct", x: 268, y: 32, width: 96, label: "HsuLab 帳號", tone: "muted" },
    { id: "keys", x: 268, y: 128, width: 96, label: "簽署裝置", sub: "你核准過的", tone: "accent" },
    { id: "m", x: 52, y: 128, width: 88, label: "你的機器" },
  ],
  edges: [
    { id: "login", from: "pc", to: "acct", label: "① 登入帳號" },
    { id: "auth", from: "pc", to: "keys", label: "② 授權這台電腦" },
    { id: "obey", from: "keys", to: "m", label: "只接受這些簽署" },
  ],
  phases: [
    {
      path: ["login"],
      nodes: ["acct"],
      note: "① 登入帳號：證明你是誰。電腦可以讀取你的應用與機器，但還不能改變機器。",
    },
    {
      path: ["auth"],
      nodes: ["keys"],
      note: "② 授權這台電腦：把它的金鑰加入你的簽署裝置。按「簽署」，每台電腦一次。",
    },
    {
      path: ["obey"],
      nodes: ["m"],
      note: "機器只接受簽署裝置的變更；入口無法代替你核准，被入侵也冒用不了。",
    },
  ],
};

/** 說明 › 選哪一種: what the service already does decides the kind, lane by lane. */
const choose: Spec = {
  label: "依服務選擇應用種類",
  height: 170,
  nodes: [
    { id: "c1", x: 72, y: 28, width: 120, label: "別人的網站", sub: "不歸你管" },
    { id: "k1", x: 258, y: 28, width: 104, label: "書籤" },
    { id: "c2", x: 72, y: 85, width: 120, label: "支援 OIDC・SAML", sub: "服務自己登入" },
    { id: "k2", x: 258, y: 85, width: 104, label: "單一登入應用" },
    { id: "c3", x: 72, y: 142, width: 120, label: "其他服務", sub: "或要限角色" },
    { id: "k3", x: 258, y: 142, width: 104, label: "自架服務" },
  ],
  edges: [
    { id: "e1", from: "c1", to: "k1" },
    { id: "e2", from: "c2", to: "k2" },
    { id: "e3", from: "c3", to: "k3" },
  ],
  phases: [
    { path: ["e1"], nodes: ["k1"], note: "別人的網站：用書籤。" },
    { path: ["e2"], nodes: ["k2"], note: "服務支援 OIDC 或 SAML：用單一登入應用。" },
    { path: ["e3"], nodes: ["k3"], note: "其他服務，或要限角色、開放外部人員：用自架服務。" },
  ],
};

/** 說明 › 開放的範圍: 直接連線 reaches any port in an approved network; Connect only what the
 * machine opens. */
const reach: Spec = {
  label: "直接連線與 Connect 連得到的範圍",
  height: 170,
  nodes: [
    { id: "g", x: 44, y: 85, width: 72, label: "入口", tone: "accent" },
    { id: "lab", x: 256, y: 28, width: 120, label: "網段裡的機器", sub: "任何連接埠" },
    { id: "svc", x: 256, y: 85, width: 120, label: "開放的服務", sub: "Connect 機器" },
    { id: "adm", x: 256, y: 142, width: 120, label: "管理介面", sub: "沒有開放", tone: "muted" },
  ],
  edges: [
    { id: "direct", from: "g", to: "lab", label: "直接連線" },
    { id: "open", from: "g", to: "svc", label: "Connect" },
    { id: "closed", from: "g", to: "adm" },
  ],
  phases: [
    { path: ["direct"], nodes: ["lab"], note: "直接連線：核准網段裡任何機器的任何連接埠。" },
    { path: ["open"], nodes: ["svc"], note: "Connect：只有機器開放的服務。" },
    { path: ["closed"], blocked: "closed", note: "機器沒開放的，例如管理介面，連不到。" },
  ],
};

/** Every explanatory diagram by id: the 說明 dialog's and the docs' (`::app-kinds` …). */
export type HelpDiagramId =
  | "choose"
  | "reach"
  | "kinds"
  | "connections"
  | "paths"
  | "enroll"
  | "signing";

const specs: Record<HelpDiagramId, Spec> = {
  choose,
  reach,
  kinds,
  connections,
  paths,
  enroll,
  signing,
};

/** One kind's own lane, for the 新增應用 picker (the help dialog compares all three). */
const kindLanes: Record<NewKind, Spec> = {
  bookmark: {
    label: "書籤：訪客直接開啟網址",
    height: 70,
    nodes: [
      { id: "v", x: 50, y: 35, width: 64, label: "訪客" },
      { id: "b", x: 250, y: 35, width: 112, label: "網站", sub: "不經 HsuLab" },
    ],
    edges: [{ id: "e", from: "v", to: "b", label: "知道網址就能開" }],
    phases: [{ path: ["e"], nodes: ["b"], note: "書籤只是應用目錄裡的連結。" }],
  },
  sso: {
    label: "單一登入應用：服務向 HsuLab 確認身分",
    height: 70,
    nodes: [
      { id: "v", x: 40, y: 35, width: 56, label: "訪客" },
      { id: "s", x: 160, y: 35, width: 96, label: "服務", badge: "SSO" },
      { id: "id", x: 278, y: 35, width: 72, label: "HsuLab", tone: "muted" },
    ],
    edges: [
      { id: "e1", from: "v", to: "s" },
      { id: "e2", from: "s", to: "id", dashed: true, label: "確認" },
    ],
    phases: [
      { path: ["e1"], nodes: ["s"], note: "訪客打開服務。" },
      { path: ["e2"], nodes: ["id"], note: "服務向 HsuLab 確認身分。" },
    ],
  },
  route: {
    label: "自架服務：入口先檢查，再轉給你的服務",
    height: 70,
    nodes: [
      { id: "v", x: 40, y: 35, width: 56, label: "訪客" },
      { id: "g", x: 160, y: 35, width: 84, label: "入口", tone: "accent" },
      { id: "r", x: 274, y: 35, width: 80, label: "你的服務" },
    ],
    edges: [
      { id: "e1", from: "v", to: "g" },
      { id: "e2", from: "g", to: "r" },
    ],
    phases: [
      { path: ["e1", "e2"], nodes: ["r"], note: "通過入口的檢查，送到你的服務。" },
      { path: ["e1", "e2"], nodes: ["g"], blocked: "e2", note: "沒有權限的人在入口被擋下。" },
    ],
  },
};

export function KindDiagram({ kind, className }: { kind: NewKind; className?: string }) {
  const spec = kindLanes[kind];
  return (
    <Diagram
      bare
      label={spec.label}
      height={spec.height}
      nodes={spec.nodes}
      edges={spec.edges}
      phases={spec.phases}
      className={className}
    />
  );
}

export function HelpDiagram({
  id,
  className,
  bare = false,
  active = true,
}: {
  id: HelpDiagramId;
  className?: string;
  /** The picture alone (the 說明 dialog's line says the rest). */
  bare?: boolean;
  /** false: still, on its first phase (a 說明 page that is not the settled one). */
  active?: boolean;
}) {
  const spec = specs[id];
  return (
    <Diagram
      bare={bare}
      label={spec.label}
      height={spec.height}
      nodes={spec.nodes}
      edges={spec.edges}
      phases={spec.phases}
      className={className}
      active={active}
    />
  );
}
