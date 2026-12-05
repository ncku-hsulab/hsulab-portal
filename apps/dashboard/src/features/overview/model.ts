import type { DirectoryApp } from "@/api/contract";
import type { AccessToken } from "@/features/access-tokens/client";
import type { GatewaySync } from "@/features/app-routes/client";
import type { InboxItem } from "@/features/notifications/client";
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
 * `signing`: someone who has to sign (owns machines or decides requests) has no signing Passkey;
 * "open" when a Passkey of theirs can start signing, "add" when every one has stopped signing for
 * good (停止簽署 is permanent), so only a new Passkey helps. No Passkey at all is one item, not two.
 */
export function workspaceAttention(
  input: {
    /** Pending Connect access requests the person may decide. */
    pendingRequests: number | null;
    signing: "open" | "add" | null;
    passkeys: number | null;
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
  if (input.passkeys === 0)
    items.push({
      id: "passkey",
      tone: input.signing ? "warn" : "info",
      title: "新增 Passkey",
      detail: input.signing ? "用來簽署機器的設定，也能登入" : "用來簽署與登入，比密碼安全",
      href: "/security/passkeys",
      action: "新增",
    });
  else if (input.signing === "add")
    items.push({
      id: "signing-passkey-new",
      tone: "warn",
      title: "新增 Passkey 來簽署",
      detail: "原本的 Passkey 已停止簽署",
      href: "/security/passkeys",
      action: "新增",
    });
  else if (input.signing === "open")
    items.push({
      id: "signing-device",
      tone: "warn",
      title: "開啟 Passkey 簽署",
      detail: "機器的設定與分享需要你簽署",
      href: "/security/passkeys",
      action: "開啟",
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

/**
 * Whether a person with no signing Passkey can turn signing on ("open") or must add a Passkey
 * ("add"): a Passkey that once signed and was revoked never signs again, whether this chain shows
 * it revoked or Connect lists it in `retiredKeyIds`.
 */
export function signingAction(
  passkeys: readonly { credentialId: string; canSign?: boolean }[],
  keys: readonly { kind: string; credentialId: string | null; revokedAt: string | null }[],
): "open" | "add" {
  const stopped = new Set(
    keys
      .filter((key) => key.kind === "PASSKEY" && key.revokedAt && key.credentialId)
      .map((key) => key.credentialId!),
  );
  return passkeys.some((passkey) => passkey.canSign !== false && !stopped.has(passkey.credentialId))
    ? "open"
    : "add";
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
    /** Unread notifications of the `alerts` category: firing system alerts. */
    alerts: readonly InboxItem[] | null;
    /** Accounts waiting for their first sign-in (待啟用), counted by the API. */
    pendingUsers: number | null;
    /** Active accounts without a passkey (they sign in by email code only). */
    passkeyless?: number | null;
    /** Backup schedules overdue or never successful, by their zh-Hant names. */
    overdueBackups?: readonly { name: string; age: string }[] | null;
    sync: GatewaySync | null;
    services: readonly Pick<ServiceSummary, "name" | "certExpiresAt">[] | null;
  },
  now = Date.now(),
): Attention[] {
  const items: Attention[] = [];
  for (const alert of input.alerts ?? [])
    items.push({
      id: `alert-${alert.id}`,
      tone: "bad",
      title: alert.title,
      detail: alert.body,
      href: alert.url || "/status",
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
  if (input.passkeyless)
    items.push({
      id: "passkeyless",
      tone: "info",
      title: `${input.passkeyless} 位成員還沒有 Passkey`,
      href: "/admin/users?status=ACTIVE&passkey=no",
      action: "查看成員",
    });
  return items;
}
