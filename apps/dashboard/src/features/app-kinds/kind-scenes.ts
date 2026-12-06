/**
 * The scenes of the 新增應用 picture (kind-stage.tsx), in percent of its band: wide screens read
 * left to right, phones top to bottom. A node keeps its id across scenes, so the stage moves it
 * instead of swapping it (`app` is 網站, 服務, 你的服務 or 你的機器).
 *
 * What the 自架服務 scenes show is the gateway's behaviour (apps/api app-routes):
 * - 直接連線: the 入口 forwards to an address it reaches itself (an approved network, or a
 *   Service in the cluster), so the service sits inside 實驗室內網 with it.
 * - Connect: hsulabd on the machine connects out to the relay, and the 入口 reaches the machine
 *   through that tunnel, so the machine can be anywhere. (自動 goes direct instead when the 入口
 *   can reach the machine; the 連線 step and 說明 cover that.)
 */
export type RouteVia = "address" | "machine";
export type Point = { x: number; y: number };

export type SceneNode = {
  id: "visitor" | "app" | "account" | "gate" | "relay";
  at: Point;
  label: string;
  sub?: string;
  icon: "visitor" | "site" | "service" | "account" | "gate" | "relay" | "machine";
  tone?: "gate";
  /** Box width in px. */
  width: { wide: number; compact: number };
};

export type SceneEdge = {
  id: string;
  /** The line draws in from here. */
  from: SceneNode["id"];
  to: SceneNode["id"];
  dashed?: boolean;
  label?: string;
  /** Crosses the open internet: a globe at `markAt` along the line (0 = from). */
  internet?: boolean;
  markAt?: number;
};

export type Scene = {
  id: "bookmark" | "sso" | "route-address" | "route-machine";
  /** For screen readers: the picture in words. */
  label: string;
  nodes: SceneNode[];
  edges: SceneEdge[];
  /** 實驗室內網, in percent of the band. */
  zone?: { left: number; top: number; right: number; bottom: number };
  /** The dot's way, node by node; it waits before `pause` (an index into `path`). */
  path: SceneNode["id"][];
  pause?: number;
};

const box = { wide: 112, compact: 148 };

export function sceneOf(
  kind: "bookmark" | "sso" | "route",
  via: RouteVia,
  compact: boolean,
): Scene {
  // One place per node and layout: [wide, compact].
  const spot = (wide: Point, narrow: Point) => (compact ? narrow : wide);
  const visitor: SceneNode = {
    id: "visitor",
    at: spot({ x: 10, y: 55 }, { x: 50, y: 8 }),
    label: "訪客",
    icon: "visitor",
    width: { wide: 80, compact: 108 },
  };
  if (kind === "bookmark")
    return {
      id: "bookmark",
      label: "訪客直接開啟網站，不經過 HsuLab。",
      nodes: [
        visitor,
        {
          id: "app",
          at: spot({ x: 80, y: 55 }, { x: 50, y: 50 }),
          label: "網站",
          sub: "不經 HsuLab",
          icon: "site",
          width: box,
        },
      ],
      edges: [{ id: "in", from: "visitor", to: "app", label: "只是捷徑" }],
      path: ["visitor", "app"],
    };
  if (kind === "sso")
    return {
      id: "sso",
      label: "訪客打開服務，服務向 HsuLab 帳號確認身分。",
      nodes: [
        visitor,
        {
          id: "app",
          at: spot({ x: 48, y: 55 }, { x: 50, y: 40 }),
          label: "服務",
          sub: "自己檢查登入",
          icon: "service",
          width: box,
        },
        {
          id: "account",
          at: spot({ x: 84, y: 55 }, { x: 50, y: 78 }),
          label: "HsuLab",
          sub: "帳號",
          icon: "account",
          width: box,
        },
      ],
      edges: [
        { id: "in", from: "visitor", to: "app" },
        { id: "check", from: "app", to: "account", dashed: true, label: "確認身分" },
      ],
      path: ["visitor", "app", "account", "app"],
    };

  const gate: SceneNode = {
    id: "gate",
    at: spot({ x: 33, y: 55 }, { x: 50, y: 34 }),
    label: "入口",
    sub: "存取保護",
    icon: "gate",
    tone: "gate",
    width: box,
  };
  if (via === "address")
    return {
      id: "route-address",
      label: "訪客先到入口；入口在實驗室內網裡，直接連到你的服務。",
      nodes: [
        visitor,
        gate,
        {
          id: "app",
          at: spot({ x: 70, y: 55 }, { x: 50, y: 67 }),
          label: "你的服務",
          sub: "位址:連接埠",
          icon: "service",
          width: box,
        },
      ],
      edges: [
        { id: "in", from: "visitor", to: "gate" },
        { id: "out", from: "gate", to: "app" },
      ],
      zone: compact
        ? { left: 6, top: 20, right: 94, bottom: 82 }
        : { left: 20, top: 24, right: 87, bottom: 88 },
      path: ["visitor", "gate", "app"],
      pause: 1,
    };
  return {
    id: "route-machine",
    label: "訪客先到入口；你的機器在實驗室內網外，主動經網際網路連到中繼，入口經中繼送到機器。",
    nodes: [
      visitor,
      gate,
      {
        id: "relay",
        at: spot({ x: 54, y: 55 }, { x: 50, y: 58 }),
        label: "中繼",
        sub: "Connect",
        icon: "relay",
        width: { wide: 96, compact: box.compact },
      },
      {
        id: "app",
        at: spot({ x: 88, y: 55 }, { x: 50, y: 92 }),
        label: "你的機器",
        sub: "hsulabd",
        icon: "machine",
        width: box,
      },
    ],
    edges: [
      { id: "in", from: "visitor", to: "gate" },
      { id: "hop", from: "gate", to: "relay" },
      // Drawn from the machine: it is the one that connects.
      {
        id: "tunnel",
        from: "app",
        to: "relay",
        dashed: true,
        internet: true,
        markAt: compact ? 0.42 : 0.46,
      },
    ],
    zone: compact
      ? { left: 6, top: 20, right: 94, bottom: 71 }
      : { left: 20, top: 24, right: 66, bottom: 88 },
    path: ["visitor", "gate", "relay", "app"],
    pause: 1,
  };
}
