import type { Tone } from "@/components/status-badge";
import type { ChangeReceipt, GatewaySync } from "../client";

/**
 * Whether a saved change is in effect at the gateways, in plain words. Pure (unit-tested): the
 * caller supplies the gateways' acks, the receipt of the change it waits for and the time.
 */

export type SyncState =
  | "unconfigured"
  | "applied"
  | "syncing"
  | "lagging"
  | "offline"
  | "unserved"
  | "outdated";
export type SyncStatus = { state: SyncState; label: string; hint: string; tone: Tone };

/** After this long without every gateway holding the change, it is reported as lagging. */
export const SYNC_GRACE_MS = 5_000;

/** What a gateway must hold: a saved change's receipt, or the newest configuration. */
export type SyncTarget = {
  configVersion: number | null;
  /** Null when only the configuration matters (no saved change to wait for). */
  generation: number | null;
  /** When the target appeared (the save, or the configuration's signing time). */
  since: number;
};

export const receiptTarget = (receipt: ChangeReceipt, savedAt: number): SyncTarget => ({
  configVersion: receipt.configVersion,
  generation: receipt.generation,
  since: savedAt,
});

/** Without a save to wait for: the newest configuration, from when it was signed. */
export const latestTarget = (sync: GatewaySync, now: number): SyncTarget => ({
  configVersion: sync.configVersion,
  generation: null,
  since: sync.configAt ? Date.parse(sync.configAt) : now,
});

/**
 * Whether an online gateway has yet to load the newest configuration: the only time a page
 * needs to re-read the status by itself.
 */
export function syncPending(sync: GatewaySync): boolean {
  if (sync.configVersion === null) return false;
  return sync.agents.some(
    (agent) => agent.online && (agent.appliedVersion ?? 0) < sync.configVersion!,
  );
}

const unservedCodes: Record<string, string> = {
  wan_disabled: "這個閘道尚未啟用 WAN 入口，路由會在啟用後生效。",
  service_not_public:
    "機器政策目前沒有開放這個服務的公開路由，閘道暫停提供；政策重新開放後會自動恢復。",
  relay_not_configured: "這個閘道還沒設定 HsuLab Connect 中繼，無法經由 tunnel 提供這條路由。",
  invalid_config: "這條路由目前不符合閘道規則（例如目的位址後來被封鎖），閘道沒有提供它。",
  network_not_approved:
    "目的 IP 已不在任何可轉送網段內（網段被移除了），閘道暫停提供；新增涵蓋它的網段或改目的地後會自動恢復。",
};

/** Reasons specific enough to be the label itself, not just "not served". */
const unservedLabels: Record<string, string> = {
  network_not_approved: "目的地不在核准網段",
};

/** Served, but not the way it was set: the gateway uses the tunnel instead of the direct path. */
const DEGRADED = "direct_unavailable";

const status = (state: SyncState, label: string, hint: string, tone: Tone): SyncStatus => ({
  state,
  label,
  hint,
  tone,
});

export function syncStatus(
  sync: GatewaySync,
  target: SyncTarget,
  routeId: string | null,
  now: number,
): SyncStatus {
  if (target.configVersion === null)
    return status("unconfigured", "尚未完成設定", "伺服器尚未完成路由服務設定。", "warn");
  const notServed = routeId ? sync.notServed.find((item) => item.routeId === routeId) : undefined;
  if (notServed)
    return status(
      "unserved",
      unservedLabels[notServed.code] ?? "閘道未提供",
      unservedCodes[notServed.code] ?? "閘道沒有提供這條路由。",
      "warn",
    );
  const online = sync.agents.filter((agent) => agent.online);
  if (!online.length)
    return status("offline", "閘道離線", "沒有連線中的閘道，無法確認變更是否生效。", "warn");
  // It refuses every signed-in request once its copy of the access state runs out.
  const outdated = online.find((agent) => agent.outdated);
  if (outdated)
    return status(
      "outdated",
      "閘道版本過舊",
      `${outdated.agentId}${outdated.agentVersion ? `（${outdated.agentVersion}）` : ""} 讀不懂目前的存取資料，請更新閘道映像。`,
      "warn",
    );
  const errorsHere = (agent: GatewaySync["agents"][number]) =>
    agent.routeErrors.filter((error) => error.routeId === routeId);
  const refusing = routeId
    ? online.find((agent) => errorsHere(agent).some((error) => error.code !== DEGRADED))
    : undefined;
  if (refusing) {
    const code = errorsHere(refusing).find((error) => error.code !== DEGRADED)!.code;
    return status(
      "unserved",
      "這個閘道無法提供此路由",
      `${refusing.agentId}：${unservedCodes[code] ?? code}`,
      "warn",
    );
  }
  const behind = online.filter(
    (agent) =>
      (agent.appliedVersion ?? 0) < target.configVersion! ||
      (target.generation !== null && (agent.accessGeneration ?? -1) < target.generation),
  );
  const tunnelled = routeId
    ? online.find((agent) => errorsHere(agent).some((error) => error.code === DEGRADED))
    : undefined;
  if (!behind.length && tunnelled)
    return status(
      "applied",
      "已生效 · 經由 tunnel",
      `${tunnelled.agentId} 連不到機器的直連位址（或它不在可轉送網段），暫時經由 tunnel。`,
      "neutral",
    );
  if (!behind.length)
    return status("applied", "已生效", "所有連線中的閘道都已載入這項變更。", "good");
  if (now - target.since < SYNC_GRACE_MS)
    return status("syncing", "同步中…", "閘道正在載入這項變更。", "neutral");
  const first = behind[0]!;
  return status(
    "lagging",
    "閘道尚未同步",
    `${first.agentId} 還沒有載入這項變更${first.lastError ? `：${first.lastError}` : ""}。`,
    "warn",
  );
}
