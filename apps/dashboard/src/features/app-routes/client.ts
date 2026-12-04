import { jsonBody, request } from "@/api/client";
import { choice, flag, integer, items, record, text } from "@/api/contract";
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

const nullableText = (value: unknown) => (value === null ? null : text(value));

export function parsePolicy(value: unknown): AccessPolicy {
  const policy = record(value);
  return {
    mode: choice(policy.mode, ["PUBLIC", "SIGN_IN"] as const),
    members: {
      enabled: flag(record(policy.members).enabled),
      rolesOnly: flag(record(policy.members).rolesOnly),
    },
    externals: { enabled: flag(record(policy.externals).enabled) },
  };
}
const strings = (value: unknown) => items(value, text);

export type MachineMode = NonNullable<AppRoute["machine"]>["mode"];
const machineModes = ["AUTO", "DIRECT", "TUNNEL"] as const;

function parseUpstream(value: unknown): AppRoute["upstream"] {
  if (value == null) return null;
  const upstream = record(value);
  return {
    scheme: choice(upstream.scheme, ["http", "https"]),
    host: text(upstream.host),
    port: integer(upstream.port),
    insecure: flag(upstream.insecure),
  };
}

function parseMachine(value: unknown) {
  if (value == null) return null;
  const machine = record(value);
  return {
    machineId: text(machine.machineId),
    service: text(machine.service),
    mode: choice(machine.mode, machineModes),
  };
}

function parseRoute(value: unknown): AppRoute {
  const data = record(value);
  const machine = parseMachine(data.machine);
  return {
    id: text(data.id),
    revision: integer(data.revision),
    applicationId: text(data.applicationId),
    name: text(data.name),
    hostnameLabel: text(data.hostnameLabel),
    hostname: text(data.hostname),
    ingress: choice(data.ingress, ["INTERNAL", "WAN"]),
    upstream: parseUpstream(data.upstream),
    machine: machine && {
      ...machine,
      directCandidate: nullableText(record(data.machine).directCandidate ?? null),
    },
    enabled: flag(data.enabled),
    accessPolicy: parsePolicy(data.accessPolicy),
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
        audience: choice(rule.audience ?? "ANY", ruleAudiences),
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

const nullableInt = (value: unknown) => (value === null ? null : integer(value));

export function parseSync(value: unknown): GatewaySync {
  const data = record(value);
  const routeIssues = (list: unknown) =>
    items(list, (item) => {
      const issue = record(item);
      return { routeId: text(issue.routeId), code: text(issue.code) };
    });
  return {
    cursor: text(data.cursor),
    configVersion: nullableInt(data.configVersion),
    configAt: nullableText(data.configAt),
    generation: integer(data.generation),
    agents: items(data.agents, (item) => {
      const agent = record(item);
      return {
        agentId: text(agent.agentId),
        online: flag(agent.online),
        appliedVersion: nullableInt(agent.appliedVersion),
        accessGeneration: nullableInt(agent.accessGeneration),
        lastSeenAt: text(agent.lastSeenAt),
        lastError: nullableText(agent.lastError),
        routeErrors: routeIssues(agent.routeErrors),
        agentVersion: nullableText(agent.agentVersion),
        outdated: flag(agent.outdated),
      };
    }),
    notServed: routeIssues(data.notServed),
  };
}

function parseReceipt(value: unknown): ChangeReceipt {
  const data = record(value);
  return {
    revision: integer(data.revision),
    configVersion: nullableInt(data.configVersion),
    generation: integer(data.generation),
  };
}

const parseSaved = (value: unknown): SavedRoute => ({
  route: parseRoute(value),
  receipt: parseReceipt(record(value).receipt),
});

export async function loadAppRoutes(signal: AbortSignal): Promise<AppRoutesOverview> {
  const data = record(await request("/admin/app-routes", { signal }));
  return {
    configured: flag(data.configured),
    wanConfigured: flag(data.wanConfigured),
    wanAddress: nullableText(data.wanAddress),
    allowAnyUpstream: flag(data.allowAnyUpstream),
    suffix: nullableText(data.suffix),
    internalSuffix: nullableText(data.internalSuffix),
    roles: items(data.roles, (item) => {
      const role = record(item);
      return { key: text(role.key), label: text(role.label) };
    }),
    networks: items(data.networks, parseNetwork),
    routes: items(data.routes, parseRoute),
    gateways: items(data.gateways, (item) => {
      const gateway = record(item);
      return {
        agentId: text(gateway.agentId),
        appliedVersion: gateway.appliedVersion === null ? null : integer(gateway.appliedVersion),
        lastSeenAt: text(gateway.lastSeenAt),
        lastError: nullableText(gateway.lastError),
        certificateNotAfter: nullableText(gateway.certificateNotAfter),
        online: flag(gateway.online),
        agentVersion: nullableText(gateway.agentVersion),
        outdated: flag(gateway.outdated),
      };
    }),
    sync: parseSync(data.sync),
  };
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
  const data = record(
    await request(
      `/admin/app-routes/${encodeURIComponent(id)}/history${cursor ? `?cursor=${cursor}` : ""}`,
      { signal },
    ),
  );
  return {
    revisions: items(data.revisions, (item) => {
      const row = record(item);
      const actor = row.actor == null ? null : record(row.actor);
      return {
        revision: integer(row.revision),
        changed: strings(row.changed),
        source: choice(row.source, [
          "WEB",
          "CLI",
          "LEASE",
          "REVERT",
          "SYSTEM",
          "MIGRATION",
          "MACHINE",
        ]),
        actor: actor && { id: text(actor.id), name: text(actor.name) },
        createdAt: text(row.createdAt),
        snapshot: row.snapshot == null ? null : parseSnapshot(row.snapshot),
      };
    }),
    nextCursor: data.nextCursor == null ? null : integer(data.nextCursor),
  };
}

function parseSnapshot(value: unknown): RouteSnapshot {
  const data = record(value);
  return {
    v: 2,
    name: text(data.name),
    hostnameLabel: text(data.hostnameLabel),
    ingress: choice(data.ingress, ["INTERNAL", "WAN"]),
    upstream: parseUpstream(data.upstream),
    machine: parseMachine(data.machine),
    enabled: flag(data.enabled),
    access: parsePolicy(data.access),
    accessRoles: strings(data.accessRoles),
    sourceAllowlist: strings(data.sourceAllowlist),
    listed: flag(data.listed),
    directoryRoles: strings(data.directoryRoles),
    category: text(data.category),
    rules: items(data.rules, (item) => {
      const rule = record(item);
      return {
        prefix: text(rule.prefix),
        methods: items(rule.methods, (method) => choice(method, ruleMethods)),
        mode: choice(rule.mode, ["PUBLIC", "SSO", "SSO_OR_TOKEN", "TOKEN"] as const),
        audience: choice(rule.audience ?? "ANY", ruleAudiences),
      };
    }),
    tokenHeader: nullableText(data.tokenHeader),
  };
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
    const started = record(
      await request("/admin/app-routes/probe", {
        ...jsonBody("POST", { ...upstream, path: "/" }),
        invalidate: false,
      }),
    );
    const id = text(started.id);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const probe = record(await request(`/admin/app-routes/probe/${encodeURIComponent(id)}`));
      const results = items(probe.results, (item) => {
        const result = record(item);
        return { tcp: text(result.tcp), tls: nullableText(result.tls) };
      });
      if (probe.status !== "pending" || Date.now() > deadline) {
        if (!results.length) return { status: "unknown", reason: null, hint: null };
        if (results.some((result) => result.tcp === "ok" && result.tls !== "invalid"))
          return { status: "ok", reason: null, hint: null };
        const first = results[0]!;
        return {
          status: "failed",
          hint: nullableText(probe.hint),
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

const parseAffected = (value: unknown) =>
  items(value, (item) => {
    const route = record(item);
    return { id: text(route.id), hostname: text(route.hostname) };
  });

/** What removing a network changes; nothing changes yet. */
export async function upstreamNetworkDeletion(id: string): Promise<NetworkDeletion> {
  const data = record(
    await request(`/admin/app-routes/networks/${encodeURIComponent(id)}/deletion`),
  );
  return {
    network: parseNetwork(data.network),
    unserved: parseAffected(data.unserved),
    relayed: parseAffected(data.relayed),
  };
}

/** Never refused while routes use it: those the preview listed stop being served. */
export async function deleteUpstreamNetwork(id: string): Promise<void> {
  await request(
    `/admin/app-routes/networks/${encodeURIComponent(id)}/delete`,
    jsonBody("POST", {}),
  );
}

/** What each server refusal means for the person editing. */
export const routeErrors: Record<string, string> = {
  invalid_hostname: "網址名稱只能用小寫英數與連字號，且不能以連字號開頭或結尾。",
  reserved_hostname: "這個名稱保留給登入或管理用途，請換一個。",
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
  sso_not_manageable: "附加的單一登入不是你管理的，只能刪除路由並保留它。",
  invalid_target: "請選一種目的服務：IP 位址或機器上的服務。",
  service_not_public: "這個服務還沒在機器政策開放公開路由",
  machine_owner_required: "只有機器擁有者或管理員可以把路由接到這台機器",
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
