import { jsonBody, request } from "@/api/client";
import { choice, flag, integer, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type AppRoutesOverview = components["schemas"]["AppRoutesOverview"];
export type AppRoute = components["schemas"]["AppRoute"];
export type AppRouteInput = components["schemas"]["AppRouteInput"];
export type UpstreamNetwork = components["schemas"]["UpstreamNetwork"];
export type RouteAccess = AppRoute["access"];
export type GatewayChange = AppRoutesOverview["changes"][number];
export type RouteRule = AppRoute["rules"][number];
export type RuleMode = RouteRule["mode"];
export const ruleMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

const nullableText = (value: unknown) => (value === null ? null : text(value));
const strings = (value: unknown) => items(value, text);

function parseRoute(value: unknown): AppRoute {
  const data = record(value);
  const upstream = record(data.upstream);
  return {
    id: text(data.id),
    revision: integer(data.revision),
    applicationId: text(data.applicationId),
    name: text(data.name),
    hostnameLabel: text(data.hostnameLabel),
    hostname: text(data.hostname),
    ingress: choice(data.ingress, ["INTERNAL", "WAN"]),
    upstream: {
      scheme: choice(upstream.scheme, ["http", "https"]),
      host: text(upstream.host),
      port: integer(upstream.port),
      insecure: flag(upstream.insecure),
    },
    enabled: flag(data.enabled),
    access: choice(data.access, ["PUBLIC", "SSO", "SSO_ROLES"]),
    accessRoles: strings(data.accessRoles),
    sourceAllowlist: strings(data.sourceAllowlist),
    listed: flag(data.listed),
    directoryRoles: strings(data.directoryRoles),
    category: text(data.category),
    rules: items(data.rules, (value) => {
      const rule = record(value);
      return {
        id: text(rule.id),
        prefix: text(rule.prefix),
        methods: items(rule.methods, (method) => choice(method, ruleMethods)),
        mode: choice(rule.mode, ["PUBLIC", "SSO", "SSO_OR_TOKEN", "TOKEN"] as const),
      };
    }),
    tokenHeader: nullableText(data.tokenHeader),
    lease: data.lease == null ? null : parseLease(data.lease),
    updatedAt: text(data.updatedAt),
  };
}

function parseLease(value: unknown): NonNullable<AppRoute["lease"]> {
  const lease = record(value);
  return {
    kind: choice(lease.kind, ["TEMPORARY", "SERVICE"]),
    expiresAt: lease.expiresAt == null ? null : text(lease.expiresAt),
    lastSeenAt: lease.lastSeenAt == null ? null : text(lease.lastSeenAt),
    device: lease.device == null ? null : text(lease.device),
  };
}

function parseNetwork(value: unknown): UpstreamNetwork {
  const data = record(value);
  return {
    id: text(data.id),
    cidr: text(data.cidr),
    label: text(data.label),
    routes: integer(data.routes),
  };
}

export async function loadAppRoutes(signal: AbortSignal): Promise<AppRoutesOverview> {
  const data = record(await request("/admin/app-routes", { signal }));
  const published = data.published === null ? null : record(data.published);
  return {
    configured: flag(data.configured),
    wanConfigured: flag(data.wanConfigured),
    wanAddress: nullableText(data.wanAddress),
    allowAnyUpstream: flag(data.allowAnyUpstream),
    upstreamPolicyChanged: flag(data.upstreamPolicyChanged),
    suffix: nullableText(data.suffix),
    internalSuffix: nullableText(data.internalSuffix),
    roles: items(data.roles, (item) => {
      const role = record(item);
      return { key: text(role.key), label: text(role.label) };
    }),
    networks: items(data.networks, parseNetwork),
    routes: items(data.routes, parseRoute),
    published: published && {
      version: integer(published.version),
      publishedAt: text(published.publishedAt),
    },
    othersPending: flag(data.othersPending),
    changes: items(data.changes, (item) => {
      const change = record(item);
      return {
        routeId: text(change.routeId),
        hostname: text(change.hostname),
        kind: choice(change.kind, ["added", "removed", "changed"]),
        fields: strings(change.fields),
        details: items(change.details, (entry) => {
          const detail = record(entry);
          return {
            field: text(detail.field),
            from: nullableText(detail.from),
            to: nullableText(detail.to),
          };
        }),
      };
    }),
    gateways: items(data.gateways, (item) => {
      const gateway = record(item);
      return {
        agentId: text(gateway.agentId),
        appliedVersion: gateway.appliedVersion === null ? null : integer(gateway.appliedVersion),
        lastSeenAt: text(gateway.lastSeenAt),
        lastError: nullableText(gateway.lastError),
        certificateNotAfter: nullableText(gateway.certificateNotAfter),
        online: flag(gateway.online),
      };
    }),
  };
}

export async function createAppRoute(input: AppRouteInput): Promise<AppRoute> {
  return parseRoute(await request("/admin/app-routes", jsonBody("POST", input)));
}

export async function updateAppRoute(
  id: string,
  expectedRevision: number,
  changes: Partial<AppRouteInput>,
): Promise<AppRoute> {
  return parseRoute(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}`,
      jsonBody("PATCH", { expectedRevision, ...changes }),
    ),
  );
}

/** Deletes the route and its entry; a linked sign-in app stays unless `deleteSso`. */
/** Deleting takes effect at once; `removalPending` means the gateway removal is being retried. */
export async function deleteAppRoute(
  id: string,
  deleteSso = false,
): Promise<{ removalPending: boolean }> {
  const data = record(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}/delete`,
      jsonBody("POST", { deleteSso }),
    ),
  );
  return { removalPending: data.removalPending === true };
}

/** Makes an OIDC/SAML app the route's sign-in; the two become one entry. */
export async function linkRouteSso(routeId: string, applicationId: string): Promise<void> {
  await request(
    `/admin/app-routes/${encodeURIComponent(routeId)}/sso`,
    jsonBody("POST", { applicationId }),
  );
}

export async function unlinkRouteSso(routeId: string): Promise<void> {
  await request(
    `/admin/app-routes/${encodeURIComponent(routeId)}/sso/unlink`,
    jsonBody("POST", {}),
  );
}

export async function addUpstreamNetwork(cidr: string, label: string): Promise<UpstreamNetwork> {
  return parseNetwork(
    await request("/admin/app-routes/networks", jsonBody("POST", { cidr, label })),
  );
}

export async function deleteUpstreamNetwork(id: string): Promise<void> {
  await request(
    `/admin/app-routes/networks/${encodeURIComponent(id)}/delete`,
    jsonBody("POST", {}),
  );
}

export async function publishGateway(expectedVersion: number | null): Promise<number> {
  return integer(
    record(await request("/admin/app-routes/publish", jsonBody("POST", { expectedVersion })))
      .version,
  );
}

/** What each server refusal means for the person editing. */
export const routeErrors: Record<string, string> = {
  wan_ingress_not_configured: "WAN 入口尚未配置完成。可先儲存，或改為內網／VPN 後套用。",
  invalid_hostname: "網址名稱只能用小寫英數與連字號，且不能以連字號開頭或結尾。",
  reserved_hostname: "這個名稱保留給登入或管理用途，請換一個。",
  not_ip: "目的地請填 IP 位址（不接受主機名稱，避免 DNS 被改指向其他地方）。",
  blocked_target:
    "這個 IP 屬於禁止轉送的範圍（本機、metadata、政策限制的叢集位址、控制節點、入口 VIP、本代理或管理員封鎖的位址）。",
  network_not_approved: "這個 IP 不在可轉送網段內，請先新增網段或確認位址。",
  invalid_source_allowlist: "來源 IP 白名單有無法辨識的項目；每行一個 IP 或 CIDR。",
  roles_required: "「需登入＋角色」至少要選一個角色。",
  unknown_role: "選了不存在的角色，請重新整理後再試。",
  hostname_exists: "這個網址已被其他路由使用。",
  route_revision_conflict: "這條路由剛被其他人修改，請重新整理後再編輯。",
  network_blocked:
    "這個網段完全落在禁止轉送的範圍，請確認 CIDR；本機、metadata、控制端點與入口 VIP 仍禁止。",
  invalid_cidr: "網段格式不正確，例如 10.70.0.0/16（網段位址不能帶主機位元）。",
  network_exists: "這個網段已經在清單中。",
  network_in_use: "仍有路由指向這個網段，請先修改或刪除那些路由。",
  gateway_not_configured: "伺服器尚未完成路由服務設定（網域、簽章金鑰或 agent token）。",
  gateway_version_conflict: "設定剛被其他人套用，請重新整理確認變更後再套用。",
  others_pending: "還有其他人的變更沒有套用。請管理員先套用，之後就能套用你的變更。",
  gateway_config_invalid: "目前的設定無法通過檢查，沒有套用。請確認每條路由的內部服務與來源限制。",
  invalid_rule:
    "路徑要以 / 開頭，只能用英數與 . _ ~ @ : + -，不能含 . 或 .. 片段，也不能是 /_hsulab。",
  duplicate_rule: "有兩條規則的路徑與方法相同。",
  sso_type_mismatch: "只能附加 OIDC 或 SAML 的單一登入應用。",
  sso_owned_by_route: "這是另一條路由自己的項目，不能當成單一登入附加。",
  reserved_application: "網站、NAS 和 Portal 的登入不能附加到路由。",
  sso_already_linked: "這個單一登入已經附加在另一條路由上。",
  route_has_sso: "這條路由已經有單一登入，先解除再換。",
  sso_not_manageable: "附加的單一登入不是你管理的，只能刪除路由並保留它。",
  invalid_token_header:
    "自訂標頭需以 X- 開頭，例如 X-Api-Key（不能用 X-Forwarded-、X-Auth-Request-、X-HsuLab-）。",
};

/** WAN routes live under `suffix`; internal ones under `internalSuffix` (same when unset). */
export function routeSuffixes(data: { suffix: string | null; internalSuffix: string | null }) {
  const wan = data.suffix ?? "apps.hsulab.net";
  return { wan, internal: data.internalSuffix ?? wan };
}
export const suffixOf = (
  suffixes: { wan: string; internal: string },
  ingress: "INTERNAL" | "WAN" | undefined,
) => (ingress === "WAN" ? suffixes.wan : suffixes.internal);
