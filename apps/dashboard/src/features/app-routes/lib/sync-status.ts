import type { Tone } from "@ncku-hsulab/ui/status-badge";
import type { UrlState } from "@/features/connect/machines/url-access";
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
  | "waiting"
  | "unfinished"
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
  /** A saved change answered before its compile finished: the newest version stands in. */
  compiling?: boolean;
};

export const receiptTarget = (receipt: ChangeReceipt, savedAt: number): SyncTarget => ({
  configVersion: receipt.configVersion,
  generation: receipt.generation,
  since: savedAt,
  compiling: receipt.configVersion === null && receipt.change != null,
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

/**
 * Saved, but no gateway serves it until its machine confirms (DESIGN.md §6 level 2: it goes
 * live by itself, so a quiet word and the details behind ⓘ).
 */
const waitingHints: Record<string, string> = {
  service_not_public: "機器允許這個服務後，自動生效。",
  machine_owner_required: "建立這個網址的人不是機器的擁有者，所以打不開。請由擁有者建立。",
};

/** The route's own state says it waits for its machine: the status before any gateway's. */
export function waitingStatus(reason: string | null): SyncStatus {
  return status(
    "waiting",
    reason === "machine_owner_required" ? "不是機器擁有者" : "等待機器確認",
    waitingHints[reason ?? ""] ?? waitingHints.service_not_public!,
    // Not the owner is a fact about this route, not a warning: quiet, the details behind ⓘ.
    "neutral",
  );
}

/**
 * The gateways hold the route, but its machine has yet to allow the URL and nothing else leads
 * there: it cannot open until someone signs, so it never reads 已生效. Any other problem is said
 * first. Served by its direct address alone, it says so: whether that one answers is not known.
 */
export function withUrlState(base: SyncStatus, url: UrlState): SyncStatus {
  const settled =
    base.state === "applied" ||
    (base.state === "waiting" && base.hint === waitingHints.service_not_public);
  if (!settled) return base;
  if (url === "unfinished")
    return status("unfinished", "還差一步", "機器還沒允許這個網址，所以打不開。", "warn");
  if (url === "no-service")
    return status("unfinished", "還差一步", "機器上沒有這個服務，所以打不開。", "warn");
  if (url === "direct-only" && base.state === "applied")
    return status("applied", "已生效 · 只靠直連", "閘道連不到機器時，網址會打不開。", "neutral");
  return base;
}

const unservedCodes: Record<string, string> = {
  wan_disabled: "這台閘道還沒開啟 WAN 入口，開啟後自動生效。",
  relay_not_configured: "這台閘道還沒設定 HsuLab Connect 中繼，請聯絡管理員。",
  invalid_config: "設定無法通過閘道檢查，例如目的位址已被封鎖。請修改目的服務。",
  network_not_approved: "目的 IP 不在可轉送網段，網址暫停。加入網段或更改目的服務後自動恢復。",
  service_not_found: "找不到這個叢集內服務，網址暫停。服務建立後自動恢復。",
  infra_suffix_unset: "基礎建設的網域還沒設定，網址暫停。設定後自動恢復。",
};

/** Reasons specific enough to be the label itself, not just "not served". */
const unservedLabels: Record<string, string> = {
  network_not_approved: "目的地不在可轉送網段",
  service_not_found: "找不到叢集內服務",
  infra_suffix_unset: "基礎建設網域未設定",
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
  const version = target.configVersion ?? (target.compiling ? sync.configVersion : null);
  if (version === null)
    return status(
      "unconfigured",
      "尚未完成設定",
      "伺服器還沒設定好自架服務，請聯絡管理員。",
      "warn",
    );
  const notServed = routeId ? sync.notServed.find((item) => item.routeId === routeId) : undefined;
  if (notServed && notServed.code in waitingHints) return waitingStatus(notServed.code);
  if (notServed)
    return status(
      "unserved",
      unservedLabels[notServed.code] ?? "閘道未提供",
      unservedCodes[notServed.code] ?? "閘道沒有提供這個網址。",
      "warn",
    );
  const online = sync.agents.filter((agent) => agent.online);
  if (!online.length)
    return status("offline", "閘道離線", "沒有連線中的閘道，無法確認是否生效。", "warn");
  // It refuses every signed-in request once its copy of the access state runs out.
  const outdated = online.find((agent) => agent.outdated);
  if (outdated)
    return status(
      "outdated",
      "閘道版本過舊",
      "有閘道讀不懂目前的存取資料，請更新閘道映像。",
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
      "這個閘道無法提供這個網址",
      `${refusing.agentId}：${unservedCodes[code] ?? code}`,
      "warn",
    );
  }
  const behind = online.filter(
    (agent) =>
      (agent.appliedVersion ?? 0) < version ||
      (target.generation !== null && (agent.accessGeneration ?? -1) < target.generation),
  );
  const tunnelled = routeId
    ? online.find((agent) => errorsHere(agent).some((error) => error.code === DEGRADED))
    : undefined;
  if (!behind.length && tunnelled)
    return status(
      "applied",
      "已生效 · 經中繼",
      `${tunnelled.agentId} 連不到直連位址（或位址不在可轉送網段），暫時經中繼。`,
      "neutral",
    );
  if (!behind.length) return status("applied", "已生效", "所有連線中的閘道都已載入。", "good");
  if (now - target.since < SYNC_GRACE_MS)
    return status("syncing", "同步中…", "閘道正在載入，通常幾秒內完成。", "neutral");
  const first = behind[0]!;
  return status(
    "lagging",
    "閘道尚未同步",
    `${first.agentId} 還沒有載入這項變更${first.lastError ? `：${first.lastError}` : ""}。`,
    "warn",
  );
}
