import type { AuditEvent, DirectoryApp } from "@/api/contract";
import type { AccessToken } from "@/features/access-tokens/client";
import type { GatewaySync } from "@/features/app-routes/client";
import { backupAge } from "@/features/operations/client";
import type { ActiveAlert } from "./client";
import type { ServiceSummary } from "@/features/operations/status/client";

/**
 * What the overviews ask of the person (docs/CONSOLE-IA.md §5), as plain data so the rules can
 * be tested. Every item leads to the page where it is fixed. A `null` input is a read that has
 * not answered (or failed): it adds nothing rather than a guess.
 */
export type Attention = {
  id: string;
  tone: "bad" | "warn" | "info";
  title: string;
  detail?: string;
  href: string;
  /** The link's words, e.g. 「去核准」. */
  action: string;
};

const DAY = 86_400_000;

/** Favorites first, then the most recently opened; at most `limit`. */
export function quickLaunch(apps: readonly DirectoryApp[], limit = 6): DirectoryApp[] {
  const opened = (app: DirectoryApp) => Date.parse(app.lastOpenedAt ?? "") || 0;
  return apps
    .filter((app) => app.favorite || app.lastOpenedAt)
    .sort((a, b) => Number(b.favorite) - Number(a.favorite) || opened(b) - opened(a))
    .slice(0, limit);
}

/** Personal tokens that stop working within a week (and are not revoked or already expired). */
export function expiringTokens(tokens: readonly AccessToken[], now = Date.now()): AccessToken[] {
  return tokens.filter((token) => {
    if (token.revokedAt || !token.expiresAt) return false;
    const left = Date.parse(token.expiresAt) - now;
    return left > 0 && left <= 7 * DAY;
  });
}

/**
 * What waits on the person on the 應用 home (2026-12-06): each with the one line that says why.
 * Setup (Passkey, signing, this device) is not here: 開始使用 has one card for all of it.
 */
export function workspaceAttention(
  input: {
    /** Pending Connect access requests the person may decide. */
    pendingRequests: number | null;
    tokens: readonly AccessToken[] | null;
  },
  now = Date.now(),
): Attention[] {
  const items: Attention[] = [];
  if (input.pendingRequests)
    items.push({
      id: "connect-requests",
      tone: "warn",
      title: `${input.pendingRequests} 個存取請求待核准`,
      detail: "有人想連到你的機器",
      href: "/connect/requests",
      action: "查看",
    });
  const expiring = input.tokens ? expiringTokens(input.tokens, now) : [];
  if (expiring.length)
    items.push({
      id: "tokens",
      tone: "warn",
      title:
        expiring.length === 1
          ? `權杖「${expiring[0]!.name}」快到期`
          : `${expiring.length} 個權杖快到期`,
      detail: "到期後，用它的腳本會停止運作",
      href: "/security/tokens",
      action: "查看",
    });
  return items;
}

/** Routes the gateways do not serve, and gateways that are offline or report an error. */
export function syncProblems(sync: GatewaySync): { routes: number; gateways: number } {
  const routes = new Set([
    ...sync.notServed.map((item) => item.routeId),
    ...sync.agents
      .filter((agent) => agent.online)
      .flatMap((agent) => agent.routeErrors.map((error) => error.routeId)),
  ]);
  const gateways = sync.agents.filter((agent) => !agent.online || agent.lastError).length;
  return { routes: routes.size, gateways };
}

/** Certificates of monitored services that expire within `days` (soonest first). */
export function expiringCertificates(
  services: readonly Pick<ServiceSummary, "name" | "certExpiresAt">[],
  now = Date.now(),
  days = 14,
) {
  return services
    .filter((service) => service.certExpiresAt)
    .map((service) => ({ name: service.name, left: Date.parse(service.certExpiresAt!) - now }))
    .filter((item) => item.left <= days * DAY)
    .sort((a, b) => a.left - b.left);
}

export function consoleAttention(
  input: {
    /** Alert groups whose latest transition is still firing (系統告警). */
    firingAlerts: readonly ActiveAlert[] | null;
    /** Accounts waiting for their first sign-in (待啟用), counted by the API. */
    pendingUsers: number | null;
    /** Backup schedules overdue or never successful, by their zh-Hant names. */
    overdueBackups?: readonly { name: string; age: string }[] | null;
    sync: GatewaySync | null;
    services: readonly Pick<ServiceSummary, "name" | "certExpiresAt">[] | null;
  },
  now = Date.now(),
): Attention[] {
  const items: Attention[] = [];
  for (const alert of input.firingAlerts ?? [])
    items.push({
      id: `alert-${alert.id}`,
      tone: alert.severity === "critical" ? "bad" : "warn",
      title: alert.count > 1 ? `${alert.title}等 ${alert.count} 項` : alert.title,
      detail: alert.summary || undefined,
      href: "/status",
      action: "查看",
    });
  if (input.sync) {
    const problems = syncProblems(input.sync);
    if (problems.routes)
      items.push({
        id: "routes-unserved",
        tone: "bad",
        title: `${problems.routes} 個自架服務沒有生效`,
        href: "/admin/apps?kind=route",
        action: "查看",
      });
    if (problems.gateways)
      items.push({
        id: "gateways",
        tone: "warn",
        title: `${problems.gateways} 個閘道離線或回報錯誤`,
        href: "/admin/apps?kind=route",
        action: "查看閘道",
      });
  }
  const certs = input.services ? expiringCertificates(input.services, now) : [];
  if (certs.length)
    items.push({
      id: "certificates",
      tone: certs[0]!.left <= 3 * DAY ? "bad" : "warn",
      title:
        certs.length === 1
          ? `「${certs[0]!.name}」的憑證${certs[0]!.left <= 0 ? "已到期" : "將在兩週內到期"}`
          : `${certs.length} 個服務的憑證將在兩週內到期`,
      href: "/status",
      action: "查看服務狀態",
    });
  for (const backup of input.overdueBackups ?? [])
    items.push({
      id: `backup-${backup.name}`,
      tone: "bad",
      title: `${backup.name}${backup.age === "沒有成功紀錄" ? "沒有成功紀錄" : `上次成功是 ${backup.age}`}`,
      href: "/admin/system",
      action: "查看備份",
    });
  if (input.pendingUsers)
    items.push({
      id: "pending-users",
      tone: "info",
      title: `${input.pendingUsers} 個帳號待啟用`,
      href: "/admin/users?status=PENDING",
      action: "查看成員",
    });
  return items;
}

/**
 * The audit events a lab admin checks once a day (管理總覽's 最近活動): sign-in approvals,
 * permission, account, app and route changes, and every failure. Routine sign-ins and the
 * dashboard's own noise (slow requests, page errors, rate limits) are left out.
 */
const changeAreas = [
  "auth.device_approval",
  "account.device_approval",
  "session.",
  "passkey.",
  "identity.",
  "mfa.",
  "admin.",
  "user.",
  "application.",
  "app_route.",
  "proxy_route_draft.",
  "gateway.",
  "access_token.",
  "api_token.",
  "sign_in.",
  "automation.",
  "mailbox.",
  "nas.",
  "github.",
  "inventory.",
  "connect_bridge.",
  "connect.",
  "operator.",
  "bootstrap.",
  "personal_prefix.",
];
const noise = ["dashboard.", "api.rate_limited"];

export function isImportantEvent(event: Pick<AuditEvent, "action" | "outcome">): boolean {
  if (noise.some((prefix) => event.action.startsWith(prefix))) return false;
  if (event.outcome === "failure") return true;
  return changeAreas.some((prefix) => event.action.startsWith(prefix));
}

/** The newest important events, in their order (newest first), at most `limit`. */
export function importantActivity<T extends Pick<AuditEvent, "action" | "outcome">>(
  events: readonly T[],
  limit = 4,
): T[] {
  return events.filter(isImportantEvent).slice(0, limit);
}

/** What a health tile shows: a number or short word, one unit, a quiet line, and a problem tone. */
export type HealthTile = {
  value: string;
  unit?: string;
  footnote?: string;
  tone?: "quiet" | "bad";
};

/** 服務: how many are monitored, and whether any is down (the only status colour). */
export function serviceTile(read: {
  status: "loading" | "error" | "ready";
  services: readonly { state: string }[] | null;
}): HealthTile {
  if (read.status === "loading") return { value: "…" };
  if (read.status === "error") return { value: "—", footnote: "暫時無法載入" };
  if (!read.services) return { value: "—", footnote: "尚未設定服務監控" };
  const down = read.services.filter((service) => service.state === "down").length;
  return {
    value: `${read.services.length}`,
    unit: "個服務",
    footnote: down ? `${down} 個無法連線` : read.services.length ? "全部正常" : undefined,
    tone: down ? "bad" : "quiet",
  };
}

const backupLabel = (name: string) =>
  name === "hourly" ? "每小時" : name === "daily" ? "每日" : name;

/**
 * 備份: the daily copy's last success (the one that matters most) and the hourly one. Any
 * schedule past its limit (or never successful) turns the tile to the problem tone, and the
 * overdue one is named, so the warning says which copy is stale.
 */
export function backupTile(
  read: {
    status: "loading" | "error" | "ready";
    schedules: readonly { name: string; lastSuccessAt: string | null }[] | null;
  },
  now = Date.now(),
): HealthTile {
  if (read.status === "loading") return { value: "…" };
  if (read.status === "error") return { value: "—", footnote: "暫時無法載入" };
  if (!read.schedules) return { value: "—", footnote: "尚未設定監控" };
  if (!read.schedules.length) return { value: "—", footnote: "監控中找不到備份排程" };
  const ages = read.schedules.map((schedule) => ({
    label: backupLabel(schedule.name),
    name: schedule.name,
    ...backupAge(schedule, now),
  }));
  const stale = ages.filter((age) => age.overdue);
  const shown = stale[0] ?? ages.find((age) => age.name === "daily") ?? ages[0]!;
  return {
    value: shown.text,
    footnote: ages.map((age) => `${age.label} ${age.text}`).join(" · "),
    tone: stale.length ? "bad" : "quiet",
  };
}
