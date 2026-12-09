import { ApiError, jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type AppRoutesOverview = components["schemas"]["AppRoutesOverview"];
export type AppRoute = components["schemas"]["AppRoute"];
export type AppRouteInput = components["schemas"]["AppRouteInput"];
export type UpstreamNetwork = components["schemas"]["UpstreamNetwork"];
export type NetworkDeletion = components["schemas"]["UpstreamNetworkDeletion"];
export type RouteAccess = AppRoute["access"];
export type AccessPolicy = AppRoute["accessPolicy"];
export type RuleAudience = AppRoute["rules"][number]["audience"];
export const ruleAudiences = ["ANY", "MEMBERS", "EXTERNALS"] as const;
export type GatewaySync = components["schemas"]["GatewaySync"];
export type ChangeReceipt = components["schemas"]["RouteChangeReceipt"];
export type RouteRevision = components["schemas"]["AppRouteRevision"];
export type RouteSnapshot = NonNullable<components["schemas"]["AppRouteSnapshot"]>;
/** A saved route and what the gateways must hold for the change to be in effect. */
export type SavedRoute = { route: AppRoute; receipt: ChangeReceipt };
export type RouteRule = AppRoute["rules"][number];
export type RuleMode = RouteRule["mode"];
export const ruleMethods = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] as const;

export type MachineMode = NonNullable<AppRoute["machine"]>["mode"];
/** Where a custom domain points now, against the public address it must point to. */
export type CustomHostCheck = components["schemas"]["CustomHostCheck"];

export const parseSync = parseAs(schemas.GatewaySync);
const parseNetwork = parseAs(schemas.UpstreamNetwork);

const parseSaved = (value: unknown): SavedRoute => {
  const { receipt, ...route } = parseAs(schemas.AppRouteChanged)(value);
  return { route, receipt };
};

export async function loadAppRoutes(signal: AbortSignal): Promise<AppRoutesOverview> {
  return parseAs(schemas.AppRoutesOverview)(await request("/admin/app-routes", { signal }));
}

/**
 * Waits (up to 20 s) for the gateways' status to differ from `since`; null when nothing changed.
 * Without `since` it answers at once.
 */
export async function waitGatewaySync(
  since: string | null,
  signal: AbortSignal,
): Promise<GatewaySync | null> {
  const query = since ? `?since=${encodeURIComponent(since)}` : "";
  const data = await request(`/admin/app-routes/sync${query}`, { signal });
  return data === undefined ? null : parseSync(data);
}

/** Every change takes effect when it is saved; the receipt says what "in effect" means. */
export async function createAppRoute(input: AppRouteInput): Promise<SavedRoute> {
  return parseSaved(await request("/admin/app-routes", jsonBody("POST", input)));
}

export async function updateAppRoute(
  id: string,
  expectedRevision: number,
  changes: Partial<AppRouteInput>,
): Promise<SavedRoute> {
  return parseSaved(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}`,
      jsonBody("PATCH", { expectedRevision, ...changes }),
    ),
  );
}

/** 復原 and 還原成這個版本: the fields changed after `toRevision` go back, as a new change. */
export async function revertAppRoute(
  id: string,
  toRevision: number,
  expectedRevision: number,
): Promise<SavedRoute> {
  return parseSaved(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}/revert`,
      jsonBody("POST", { toRevision, expectedRevision }),
    ),
  );
}

export async function loadRouteHistory(
  id: string,
  signal: AbortSignal,
  cursor?: number,
): Promise<{ revisions: RouteRevision[]; nextCursor: number | null }> {
  return parseAs(schemas.AppRouteHistory)(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}/history${cursor ? `?cursor=${cursor}` : ""}`,
      { signal },
    ),
  );
}

export type ProbeResult = {
  status: "ok" | "failed" | "unknown";
  /** Why it failed, in plain words; null when it worked or nothing could be checked. */
  reason: string | null;
  /** Portal's note on a failure (a refused cluster address may be its NetworkPolicy). */
  hint: string | null;
};

const tcpReasons: Record<string, string> = {
  timeout: "TCP 逾時",
  refused: "連線被拒絕",
  unreachable: "無法連到這個位址",
  error: "閘道無法連線",
};

/**
 * Asks every online gateway to connect to an upstream (the same check `hsulab expose` runs)
 * and waits up to `timeoutMs`. "unknown" when nothing could answer: no gateway online, the
 * probe limit, or the check itself failed; a save is never blocked by it.
 */
export async function probeUpstream(
  upstream: NonNullable<AppRoute["upstream"]>,
  timeoutMs = 8_000,
): Promise<ProbeResult> {
  try {
    const { id } = parseAs(schemas.GatewayProbeAccepted)(
      await request("/admin/app-routes/probe", {
        ...jsonBody("POST", { ...upstream, path: "/" }),
        invalidate: false,
      }),
    );
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const probe = parseAs(schemas.GatewayProbe)(
        await request(`/admin/app-routes/probe/${encodeURIComponent(id)}`),
      );
      const { results } = probe;
      if (probe.status !== "pending" || Date.now() > deadline) {
        if (!results.length) return { status: "unknown", reason: null, hint: null };
        if (results.some((result) => result.tcp === "ok" && result.tls !== "invalid"))
          return { status: "ok", reason: null, hint: null };
        const first = results[0]!;
        return {
          status: "failed",
          hint: probe.hint,
          reason:
            first.tcp === "ok" && first.tls === "invalid"
              ? "TLS 憑證不受信任"
              : (tcpReasons[first.tcp] ?? "無法連線"),
        };
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  } catch {
    return { status: "unknown", reason: null, hint: null };
  }
}

/** Deletes the route and its entry; a linked sign-in app stays unless `deleteSso`. */
/** Deleting takes effect at once; `removalPending` means the configuration is still being retried. */
export async function deleteAppRoute(
  id: string,
  deleteSso = false,
): Promise<{ removalPending: boolean }> {
  const { removalPending } = parseAs(schemas.RouteDeleted)(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}/delete`,
      jsonBody("POST", { deleteSso }),
    ),
  );
  return { removalPending };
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

/** What removing a network changes; nothing changes yet. */
export async function upstreamNetworkDeletion(id: string): Promise<NetworkDeletion> {
  return parseAs(schemas.UpstreamNetworkDeletion)(
    await request(`/admin/app-routes/networks/${encodeURIComponent(id)}/deletion`),
  );
}

/** Never refused while routes use it: those the preview listed stop being served. */
export async function deleteUpstreamNetwork(id: string): Promise<void> {
  await request(
    `/admin/app-routes/networks/${encodeURIComponent(id)}/delete`,
    jsonBody("POST", {}),
  );
}

/** 重新檢查: the save's rules for a custom domain, then where public DNS sends it. */
export async function checkCustomHost(host: string, routeId?: string): Promise<CustomHostCheck> {
  return parseAs(schemas.CustomHostCheck)(
    await request(
      "/admin/app-routes/custom-host-check",
      jsonBody("POST", routeId ? { host, routeId } : { host }),
    ),
  );
}

/** A save refused because the custom domain's DNS does not point here yet, as a check. */
export function customHostDnsOf(failure: unknown): CustomHostCheck | null {
  if (!(failure instanceof ApiError) || failure.code !== "custom_host_dns") return null;
  const parsed = schemas.CustomHostDnsProblem.safeParse(failure.body);
  if (!parsed.success) return null;
  const { error: _error, ...check } = parsed.data;
  return { ...check, ok: false };
}

/** One line: what the name points to now and what to change. */
export function customHostDnsText(check: CustomHostCheck): string {
  if (check.ok) return `DNS 已指向 ${check.expected}。`;
  if (check.reason === "unreachable") return `暫時查不到 ${check.host} 的 DNS，請稍後重新檢查。`;
  if (check.reason === "missing")
    return `${check.host} 還沒有 DNS 記錄，請新增 A 記錄指向 ${check.expected}。`;
  const also = [
    ...(check.found.some((address) => address.includes(":")) ? ["刪除 AAAA 記錄"] : []),
    ...(check.proxied ? ["關閉 Cloudflare 代理"] : []),
  ];
  return `${check.host} 目前指向 ${check.found.join("、")}，請改成 ${check.expected}${
    also.length ? ` 並${also.join("、")}` : ""
  }。`;
}

/** What each server refusal means for the person editing. */
export const routeErrors: Record<string, string> = {
  invalid_hostname: "網址名稱只能用小寫英數與連字號，且不能以連字號開頭或結尾。",
  reserved_hostname: "這個名稱保留給登入或管理用途，請換一個。",
  custom_host_invalid: "請輸入完整的網域名稱，例如 docs.example.org。",
  custom_host_reserved: "這個網域由平台使用，請換一個。",
  custom_host_needs_wan: "自訂網域只能用在公開網路（WAN）入口。",
  custom_host_unavailable: "公開入口位址尚未設定，暫時不能使用自訂網域。",
  custom_host_admin_only: "實驗室網域只有管理員可以設定或變更。",
  not_ip: "目的地請填 IP 位址，或叢集內服務的名稱（服務.命名空間.svc）。其他主機名稱不接受。",
  blocked_target:
    "這個目的地屬於禁止轉送的範圍（本機、metadata、政策限制的叢集位址、控制節點、入口 VIP、本代理或管理員封鎖的位址）。叢集內服務須解析到 Service 位址，不接受 ExternalName 與系統命名空間。",
  service_not_found: "查不到這個叢集內服務，請確認名稱與命名空間。",
  host_too_long: "位址太長。",
  network_not_approved: "這個 IP 不在可轉送網段內，請先新增網段或確認位址。",
  invalid_source_allowlist: "來源 IP 白名單有無法辨識的項目；每行一個 IP 或 CIDR。",
  roles_required: "限定角色時至少要選一個角色。",
  audience_required: "需要登入時，至少要讓 HsuLab 成員或外部人員其中一種人登入。",
  unknown_role: "選了不存在的角色，請重新整理後再試。",
  hostname_exists: "這個網址已被其他路由使用。",
  route_revision_conflict: "這條路由剛被其他人修改了同一項設定，請重新整理後再編輯。",
  revision_not_found: "這個版本已不在變更紀錄裡。",
  network_blocked:
    "這個網段完全落在禁止轉送的範圍，請確認 CIDR；本機、metadata、控制端點與入口 VIP 仍禁止。",
  invalid_cidr: "網段格式不正確，例如 10.70.0.0/16（網段位址不能帶主機位元）。",
  network_exists: "這個網段已經在清單中。",
  gateway_not_configured: "伺服器尚未完成路由服務設定（網域、簽章金鑰或 agent token）。",
  gateway_config_invalid: "這項變更會讓閘道設定無法通過檢查，沒有儲存。請確認目的服務與來源限制。",
  invalid_rule:
    "路徑要以 / 開頭，只能用英數與 . _ ~ @ : + -，不能含 . 或 .. 片段，也不能是 /_hsulab。",
  duplicate_rule: "有兩條規則的路徑與方法相同。",
  sso_type_mismatch: "只能附加 OIDC 或 SAML 的單一登入應用。",
  sso_owned_by_route: "這是另一條路由自己的項目，不能當成單一登入附加。",
  reserved_application: "網站、NAS 和 Portal 的登入不能附加到路由。",
  sso_already_linked: "這個單一登入已經附加在另一條路由上。",
  route_has_sso: "這條路由已經有單一登入，先解除再換。",
  sso_owner_mismatch: "兩個應用的負責人不同；請先把其中一個交給同一位負責人。",
  sso_not_manageable: "附加的單一登入不是你管理的，只能刪除路由並保留它。",
  invalid_target: "請選一種目的服務：IP 位址或機器上的服務。",
  service_not_public: "這個服務還沒在機器政策開放公開路由",
  machine_owner_required: "只有機器擁有者或管理員可以把路由接到這台機器",
  zone_admin_only: "只有管理員可以把路由放在實驗室或基礎建設。",
  zone_needs_owner: "個人服務需要一位負責人（人員），先在設定指定負責人。",
  member_upstream_refused: "個人服務不能指向實驗室的基礎設施，請改用其他位址。",
  zone_unavailable: "伺服器尚未設定這個網域。",
  infra_needs_sign_in: "基礎建設必須登入才能開啟，不能設為免登入。",
  infra_owner_admin_only: "基礎建設只能由管理員負責。",
  slug_exists: "這個應用程式代號已被使用，請換一個名稱或稍後再試。",
  invalid_token_header:
    "自訂標頭需以 X- 開頭，例如 X-Api-Key（不能用 X-Forwarded-、X-Auth-Request-、X-HsuLab-）。",
};

export type RouteZone = "LAB" | "INFRA" | "MEMBER";
/** What the overview says about names: the suffixes, the INFRA zone and the caller's namespace. */
type NameData = {
  suffix: string | null;
  internalSuffix: string | null;
  infraSuffix?: string | null | undefined;
  namespace?: string | undefined;
  zonesAllowed?: boolean | undefined;
};

/**
 * WAN routes live under `suffix`, internal ones under `internalSuffix` (same when unset).
 * Zones: a person's own service is `<label>.<namespace>.<suffix>`, infrastructure
 * `<label>.<infraSuffix>`; only administrators (`zonesAllowed`) choose other than MEMBER.
 */
export function routeSuffixes(data: NameData) {
  const wan = data.suffix ?? "apps.hsulab.net";
  return {
    wan,
    internal: data.internalSuffix ?? wan,
    infra: data.infraSuffix ?? null,
    namespace: data.namespace ?? "",
    zonesAllowed: data.zonesAllowed ?? false,
  };
}
export type RouteSuffixes = ReturnType<typeof routeSuffixes>;
export const suffixOf = (
  suffixes: { wan: string; internal: string },
  ingress: "INTERNAL" | "WAN" | undefined,
) => (ingress === "WAN" ? suffixes.wan : suffixes.internal);

/** The name a route's label sits under (`namespace`: the route's own; else the caller's). */
export function parentOf(
  suffixes: RouteSuffixes,
  route: {
    ingress?: "INTERNAL" | "WAN" | undefined;
    zone?: RouteZone | undefined;
    namespace?: string | undefined;
  },
) {
  if (route.zone === "INFRA" && suffixes.infra) return suffixes.infra;
  const suffix = suffixOf(suffixes, route.zone === "INFRA" ? "WAN" : route.ingress);
  const namespace = route.namespace || suffixes.namespace;
  return route.zone === "MEMBER" && namespace ? `${namespace}.${suffix}` : suffix;
}

/** Where a route is served: its custom host, or `<label>.<parent>` (as the server says). */
export const hostOf = (
  data: NameData,
  route: {
    hostnameLabel: string;
    ingress?: "INTERNAL" | "WAN" | undefined;
    customHost?: string | null | undefined;
    zone?: RouteZone | undefined;
    namespace?: string | undefined;
  },
) => route.customHost ?? `${route.hostnameLabel}.${parentOf(routeSuffixes(data), route)}`;
