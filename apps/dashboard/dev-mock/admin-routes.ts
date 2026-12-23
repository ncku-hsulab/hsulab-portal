/**
 * DEV ONLY. See admin.ts: 應用路由 for the console (routes, networks, gateways, sync), one
 * route's saves, history and revert, probing a target, and deleting a route or a network.
 * State lives in memory, so a save shows up on the next read; restarting the mock resets it.
 */
import { HOUR, iso, ok, type MockContext, type MockReply, type MockRequest } from "./admin-shared";

type Rule = { id: string; prefix: string; methods: string[]; mode: string; audience?: string };
type Policy = {
  mode: "PUBLIC" | "SIGN_IN";
  members: { enabled: boolean; rolesOnly: boolean };
  externals: { enabled: boolean };
};
const policy = (
  mode: Policy["mode"],
  rolesOnly: boolean,
  externals = false,
  members = true,
): Policy => ({
  mode,
  members: { enabled: members, rolesOnly },
  externals: { enabled: externals },
});
const legacyOf = (value: Policy) =>
  value.mode === "PUBLIC"
    ? "PUBLIC"
    : value.members.enabled && !value.members.rolesOnly
      ? "SSO"
      : "SSO_ROLES";
type Route = {
  id: string;
  revision: number;
  applicationId: string;
  name: string;
  hostnameLabel: string;
  ingress: "INTERNAL" | "WAN";
  customHost?: string | null;
  /** LAB when unset (the seeded routes). */
  zone?: "LAB" | "INFRA" | "MEMBER";
  namespace?: string;
  upstream: { scheme: string; host: string; port: number; insecure: boolean } | null;
  machine: {
    machineId: string;
    service: string;
    mode: string;
    directCandidate: string | null;
  } | null;
  enabled: boolean;
  accessPolicy: Policy;
  accessRoles: string[];
  sourceAllowlist: string[];
  listed: boolean;
  directoryRoles: string[];
  category: string;
  rules: Rule[];
  tokenHeader: string | null;
  status: "live" | "waiting_machine";
  statusReason: string | null;
  lease: null | {
    kind: string;
    expiresAt: string | null;
    lastSeenAt: string | null;
    device: string | null;
  };
  updatedAt: string;
};
type Revision = {
  revision: number;
  changed: string[];
  source: string;
  actor: { id: string; name: string } | null;
  createdAt: string;
  snapshot: Record<string, unknown>;
};

const SUFFIX = "apps.example.test";
const INTERNAL_SUFFIX = "lab.example.test";
const INFRA_SUFFIX = "infra.example.test";
/** APP_ROUTE_LAB_DOMAINS: custom domains under these are administrators' to set. */
const LAB_DOMAINS = ["example.test"];
const WAN_ADDRESS = "203.0.113.10";
/**
 * Public DNS for custom domains: names starting with `cf-` look proxied by Cloudflare, `new-`
 * have no record yet, everything else points at the public address.
 */
function mockDns(host: string) {
  const found = host.startsWith("cf-")
    ? ["104.21.3.4", "172.67.1.2"]
    : host.startsWith("new-")
      ? []
      : [WAN_ADDRESS];
  const points = found.length === 1 && found[0] === WAN_ADDRESS;
  return {
    ok: points,
    host,
    expected: WAN_ADDRESS,
    found,
    reason: points ? null : found.length ? ("mismatch" as const) : ("missing" as const),
    proxied: host.startsWith("cf-"),
  };
}
const labHost = (host: string | null | undefined) =>
  host != null && LAB_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`));
/** Why a custom domain is refused before its DNS is asked, as the API answers. */
function customHostRule(
  host: string | null | undefined,
  previous: string | null | undefined,
  admin: boolean,
  routeId: string | null,
): MockReply | null {
  if ((labHost(host) || labHost(previous)) && !admin)
    return ok({ error: "custom_host_admin_only" }, 403);
  if (!host) return null;
  if (!/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(host))
    return ok({ error: "custom_host_invalid" }, 400);
  if (
    host === "example.test" ||
    host.endsWith(`.${SUFFIX}`) ||
    host.endsWith(`.${INTERNAL_SUFFIX}`)
  )
    return ok({ error: "custom_host_reserved" }, 400);
  if (routes.some((other) => other.id !== routeId && other.customHost === host))
    return ok({ error: "hostname_exists" }, 409);
  return null;
}
/** Why a save with this custom domain is refused (null: it may go live). */
function customHostRefusal(
  host: string | null | undefined,
  previous: string | null | undefined,
  admin: boolean,
  routeId: string | null,
): MockReply | null {
  const refused = customHostRule(host, previous, admin, routeId);
  if (refused || !host) return refused;
  const { ok: points, ...check } = mockDns(host);
  return points ? null : ok({ error: "custom_host_dns", ...check }, 422);
}
const hostOf = (
  route: Pick<Route, "hostnameLabel" | "ingress" | "customHost" | "zone" | "namespace">,
) => {
  if (route.customHost) return route.customHost;
  if (route.zone === "INFRA") return `${route.hostnameLabel}.${INFRA_SUFFIX}`;
  const suffix = route.ingress === "WAN" ? SUFFIX : INTERNAL_SUFFIX;
  return route.zone === "MEMBER" && route.namespace
    ? `${route.hostnameLabel}.${route.namespace}.${suffix}`
    : `${route.hostnameLabel}.${suffix}`;
};

/** Fixed app IDs, so a route's entry page has a stable URL (/admin/routes/a/<applicationId>). */
export const routeAppIds = {
  jupyter: "7f6e5d4c-4000-4000-8000-000000000001",
  ollama: "7f6e5d4c-4000-4000-8000-000000000002",
  status: "7f6e5d4c-4000-4000-8000-000000000003",
};

let routes: Route[] = [
  {
    id: "8a7b6c5d-3000-4000-8000-000000000001",
    revision: 4,
    applicationId: routeAppIds.jupyter,
    name: "Jupyter",
    hostnameLabel: "notebook",
    ingress: "WAN",
    upstream: { scheme: "http", host: "10.70.50.20", port: 8888, insecure: false },
    machine: null,
    enabled: true,
    accessPolicy: policy("SIGN_IN", true, true),
    accessRoles: ["member"],
    sourceAllowlist: ["140.116.0.0/16"],
    listed: true,
    directoryRoles: ["member"],
    category: "研究工具",
    rules: [
      { id: "r-1", prefix: "/api", methods: [], mode: "SSO_OR_TOKEN", audience: "ANY" },
      { id: "r-2", prefix: "/static", methods: ["GET", "HEAD"], mode: "PUBLIC", audience: "ANY" },
      { id: "r-4", prefix: "/admin", methods: [], mode: "SSO", audience: "MEMBERS" },
    ],
    tokenHeader: null,
    status: "live",
    statusReason: null,
    lease: null,
    updatedAt: iso(-2 * HOUR),
  },
  {
    id: "8a7b6c5d-3000-4000-8000-000000000002",
    revision: 2,
    applicationId: routeAppIds.ollama,
    name: "Ollama",
    hostnameLabel: "ollama",
    ingress: "INTERNAL",
    upstream: null,
    machine: {
      machineId: "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10",
      service: "ollama",
      mode: "AUTO",
      directCandidate: "10.70.20.5:11434",
    },
    enabled: true,
    accessPolicy: policy("SIGN_IN", false),
    accessRoles: [],
    sourceAllowlist: [],
    listed: true,
    directoryRoles: ["member"],
    category: "研究工具",
    rules: [{ id: "r-3", prefix: "/api", methods: [], mode: "TOKEN" }],
    tokenHeader: "X-Api-Key",
    // MOCK_ROUTE_WAITING=1: the machine route waits for Connect to confirm it (等待機器確認).
    status: process.env.MOCK_ROUTE_WAITING ? "waiting_machine" : "live",
    statusReason: null,
    lease: {
      kind: "SERVICE",
      expiresAt: null,
      lastSeenAt: iso(-60_000),
      device: "gpu1",
    },
    updatedAt: iso(-26 * HOUR),
  },
  {
    id: "8a7b6c5d-3000-4000-8000-000000000003",
    revision: 1,
    applicationId: routeAppIds.status,
    name: "狀態頁",
    hostnameLabel: "status",
    ingress: "WAN",
    upstream: { scheme: "https", host: "10.70.50.31", port: 443, insecure: true },
    machine: null,
    enabled: false,
    accessPolicy: policy("PUBLIC", false),
    accessRoles: [],
    sourceAllowlist: [],
    listed: false,
    directoryRoles: [],
    category: "實驗室服務",
    rules: [],
    tokenHeader: null,
    status: "live",
    statusReason: null,
    lease: null,
    updatedAt: iso(-9 * 24 * HOUR),
  },
];

/** The routes attached to a machine's service, as Portal's directory tells Connect. */
export const routesOfService = (machineId: string, service: string) =>
  routes
    .filter((route) => route.machine?.machineId === machineId && route.machine.service === service)
    .map((route) => ({ routeId: route.id, host: hostOf(route) }));

let networks = [
  { id: "n-1", cidr: "10.70.0.0/16", label: "實驗室內網", routes: 2 },
  { id: "n-2", cidr: "140.116.0.0/16", label: "校內", routes: 0 },
];

let configVersion = 12;
let generation = 7;

const snapshotOf = (route: Route) => ({
  v: 2,
  name: route.name,
  hostnameLabel: route.hostnameLabel,
  ingress: route.ingress,
  customHost: route.customHost ?? null,
  upstream: route.upstream,
  machine: route.machine && {
    machineId: route.machine.machineId,
    service: route.machine.service,
    mode: route.machine.mode,
  },
  enabled: route.enabled,
  access: route.accessPolicy,
  accessRoles: route.accessRoles,
  sourceAllowlist: route.sourceAllowlist,
  listed: route.listed,
  directoryRoles: route.directoryRoles,
  category: route.category,
  rules: route.rules.map(({ prefix, methods, mode, audience }) => ({
    prefix,
    methods,
    mode,
    audience: audience ?? "ANY",
  })),
  tokenHeader: route.tokenHeader,
});

const history = new Map<string, Revision[]>();
function historyOf(route: Route, context: MockContext): Revision[] {
  let list = history.get(route.id);
  if (!list) {
    const actor = { id: context.me.id, name: context.me.displayName };
    list = Array.from({ length: route.revision }, (_, index) => {
      const revision = route.revision - index;
      const fields = [["upstream"], ["access", "accessRoles"], ["rules"], ["sourceAllowlist"]];
      return {
        revision,
        changed: revision === 1 ? [] : fields[revision % fields.length]!,
        source: revision === 1 ? "WEB" : revision === 2 ? "CLI" : "WEB",
        actor:
          revision === 2 ? { id: context.people.wang!.id, name: context.people.wang!.name } : actor,
        createdAt: iso(-(index * 26 + 2) * HOUR),
        snapshot: snapshotOf(route),
      };
    });
    history.set(route.id, list);
  }
  return list;
}

function sync(sinceRoute?: string) {
  return {
    cursor: `${configVersion}:${generation}`,
    configVersion,
    configAt: iso(-HOUR),
    generation,
    agents: [
      {
        agentId: "gw-hsinchu-1",
        online: true,
        appliedVersion: configVersion,
        accessGeneration: generation,
        lastSeenAt: iso(-20_000),
        lastError: null,
        routeErrors: [],
        agentVersion: "v0.1.85",
        outdated: false,
      },
      {
        agentId: "gw-hsinchu-2",
        online: true,
        appliedVersion: configVersion,
        accessGeneration: generation,
        lastSeenAt: iso(-25_000),
        lastError: null,
        routeErrors: sinceRoute ? [] : [{ routeId: routes[1]!.id, code: "direct_unavailable" }],
        // MOCK_GATEWAY_OUTDATED=1 shows the 閘道版本過舊 state.
        agentVersion: process.env.MOCK_GATEWAY_OUTDATED ? null : "v0.1.85",
        outdated: Boolean(process.env.MOCK_GATEWAY_OUTDATED),
      },
      {
        agentId: "gw-backup",
        online: false,
        appliedVersion: configVersion - 1,
        accessGeneration: generation - 1,
        lastSeenAt: iso(-3 * HOUR),
        lastError: null,
        routeErrors: [],
        agentVersion: null,
        outdated: true,
      },
    ],
    notServed: [],
    warnings: [],
  };
}

const routeJson = (route: Route) => ({
  ...route,
  access: legacyOf(route.accessPolicy),
  rules: route.rules.map((rule) => ({ ...rule, audience: rule.audience ?? "ANY" })),
  customHost: route.customHost ?? null,
  zone: route.zone ?? "LAB",
  namespace: route.namespace ?? "",
  hostname: hostOf(route),
});
const saved = (route: Route) => ({
  ...routeJson(route),
  receipt: { revision: route.revision, configVersion, generation },
});

/** A route app's owner after a hand-off (負責人); the signed-in person until then. */
const routeOwners = new Map<string, { id: string; name: string; kind?: string }>();

/** PATCH /admin/apps/{id} with `owner` for a route's app; false when it is not one. */
export function setRouteOwner(
  applicationId: string,
  owner: { id: string; name: string; kind?: string },
) {
  if (!routes.some((route) => route.applicationId === applicationId)) return false;
  routeOwners.set(applicationId, owner);
  return true;
}

/** Each route's entry in 應用目錄 (managedBy app-route), for admin-apps.ts to list. */
export function mockRouteApps(context: MockContext) {
  return routes.map((route, index) => ({
    id: route.applicationId,
    slug: route.hostnameLabel,
    name: route.name,
    description: "",
    category: route.category,
    url: `https://${hostOf(route)}`,
    type: route.accessPolicy.mode === "PUBLIC" ? "BOOKMARK" : "FORWARD_AUTH",
    managedBy: "app-route",
    enabled: route.enabled,
    listed: route.listed,
    requiresNasAccount: false,
    oidcClientId: null,
    roles: route.accessRoles,
    directoryRoles: route.directoryRoles,
    sortOrder: 10 + index,
    iconId: null,
    owner: routeOwners.has(route.applicationId)
      ? routeOwners.get(route.applicationId)!
      : { kind: "person" as const, id: context.me.id, name: context.me.displayName },
    maintenance: null,
    links: [],
    ssoApplicationId: null,
    routeApplicationId: null,
    linkable: false,
    updatedAt: route.updatedAt,
  }));
}

function save(route: Route, changes: Partial<Route>, context: MockContext, source = "WEB") {
  const changed = Object.keys(changes).filter(
    (key) =>
      JSON.stringify((route as Record<string, unknown>)[key]) !==
      JSON.stringify((changes as Record<string, unknown>)[key]),
  );
  Object.assign(route, changes, { revision: route.revision + 1, updatedAt: iso() });
  configVersion += 1;
  generation += 1;
  historyOf(route, context).unshift({
    revision: route.revision,
    changed,
    source,
    actor: { id: context.me.id, name: context.me.displayName },
    createdAt: iso(),
    snapshot: snapshotOf(route),
  });
}

export async function adminRoutesMock(
  request: MockRequest,
  context: MockContext,
): Promise<MockReply> {
  const { path, method } = request;
  if (!path.startsWith("/admin/app-routes")) return undefined;
  const parts = path.split("/").filter(Boolean).slice(2);

  if (parts.length === 0 && method === "GET")
    return ok({
      configured: true,
      wanAddress: WAN_ADDRESS,
      wanConfigured: true,
      allowAnyUpstream: false,
      suffix: SUFFIX,
      internalSuffix: INTERNAL_SUFFIX,
      infraSuffix: INFRA_SUFFIX,
      namespace: context.me.username,
      zonesAllowed: context.me.roles.includes("admin"),
      labDomains: LAB_DOMAINS,
      labDomainsAllowed: context.me.roles.includes("admin"),
      roles: [
        { key: "member", label: "成員" },
        { key: "admin", label: "管理員" },
        { key: "student", label: "學生" },
      ],
      networks,
      routes: routes.map(routeJson),
      gateways: sync().agents.map((agent) => ({
        agentId: agent.agentId,
        appliedVersion: agent.appliedVersion,
        lastSeenAt: agent.lastSeenAt,
        lastError: agent.lastError,
        certificateNotAfter: iso(60 * 24 * HOUR),
        online: agent.online,
        agentVersion: agent.agentVersion,
        outdated: agent.outdated,
      })),
      sync: sync(),
    });
  if (parts[0] === "custom-host-check" && method === "POST") {
    const { host, routeId } = (await request.json()) as { host: string; routeId?: string };
    return (
      customHostRule(
        host,
        routes.find((item) => item.id === routeId)?.customHost,
        context.me.roles.includes("admin"),
        routeId ?? null,
      ) ?? ok(mockDns(host))
    );
  }
  if (parts.length === 0 && method === "POST") {
    const { access, ...input } = (await request.json()) as Partial<Route> & { access?: string };
    const refused = customHostRefusal(
      input.customHost,
      null,
      context.me.roles.includes("admin"),
      null,
    );
    if (refused) return refused;
    const admin = context.me.roles.includes("admin");
    const zone = input.zone ?? "MEMBER";
    if (zone !== "MEMBER" && !admin) return ok({ error: "zone_admin_only" }, 403);
    const route: Route = {
      ...(input as Route),
      customHost: input.customHost ?? null,
      machine: input.machine ? { ...input.machine, directCandidate: null } : null,
      zone,
      namespace: zone === "MEMBER" ? context.me.username : "",
      ...(zone === "INFRA" ? { ingress: "WAN" as const } : {}),
      accessPolicy:
        input.accessPolicy ??
        policy(access === "PUBLIC" ? "PUBLIC" : "SIGN_IN", access === "SSO_ROLES"),
      id: crypto.randomUUID(),
      applicationId: crypto.randomUUID(),
      revision: 1,
      rules: [],
      tokenHeader: null,
      status: "live",
      statusReason: null,
      lease: null,
      updatedAt: iso(),
    };
    routes = [...routes, route];
    configVersion += 1;
    return ok(saved(route));
  }
  if (parts[0] === "sync") {
    // A long poll: answer with "nothing changed" after a while, never in a tight loop.
    if (request.url.searchParams.get("since")) {
      await new Promise((resolve) => setTimeout(resolve, 15_000));
      return ok(undefined, 204);
    }
    return ok(sync());
  }
  if (parts[0] === "probe") {
    if (method === "POST") return ok({ id: "probe-1" });
    return ok({ status: "done", results: [{ tcp: "ok", tls: null }] });
  }
  if (parts[0] === "networks") {
    if (parts.length === 1 && method === "POST") {
      const { cidr, label } = (await request.json()) as { cidr: string; label: string };
      const network = { id: `n-${networks.length + 1}`, cidr, label, routes: 0 };
      networks = [...networks, network];
      return ok(network);
    }
    const network = networks.find((item) => item.id === parts[1]);
    if (!network) return ok({ code: "not_found" }, 404);
    if (parts[2] === "deletion")
      return ok({
        network,
        unserved: network.routes
          ? routes
              .filter((route) => route.upstream)
              .map((route) => ({ id: route.id, hostname: hostOf(route) }))
          : [],
        relayed: network.routes
          ? routes
              .filter((route) => route.machine)
              .map((route) => ({ id: route.id, hostname: hostOf(route) }))
          : [],
      });
    if (parts[2] === "delete") {
      networks = networks.filter((item) => item.id !== network.id);
      return ok({ ok: true });
    }
  }

  const route = routes.find((item) => item.id === parts[0]);
  if (!route) return ok({ code: "not_found" }, 404);
  if (parts.length === 1 && method === "PATCH") {
    const { expectedRevision: _, ...changes } = (await request.json()) as Partial<Route> & {
      expectedRevision?: number;
    };
    if (changes.customHost !== undefined && changes.customHost !== (route.customHost ?? null)) {
      const refused = customHostRefusal(
        changes.customHost,
        route.customHost,
        context.me.roles.includes("admin"),
        route.id,
      );
      if (refused) return refused;
    }
    if (changes.machine) changes.machine = { ...changes.machine, directCandidate: null };
    save(route, changes, context);
    return ok(saved(route));
  }
  if (parts[1] === "history") return ok({ revisions: historyOf(route, context), nextCursor: null });
  const tools = await accessToolsMock(route, parts, request, context);
  if (tools) return tools;
  if (parts[1] === "revert") {
    const { toRevision } = (await request.json()) as { toRevision: number };
    const target = historyOf(route, context).find((item) => item.revision === toRevision);
    if (!target) return ok({ code: "revision_not_found" }, 404);
    const { v: _, access, ...snapshot } = target.snapshot;
    save(route, { ...snapshot, accessPolicy: access } as Partial<Route>, context, "REVERT");
    return ok(saved(route));
  }
  if (parts[1] === "delete") {
    routes = routes.filter((item) => item.id !== route.id);
    configVersion += 1;
    return ok({ ok: true, removalPending: false });
  }
  return undefined;
}

type MockToken = {
  id: string;
  name: string;
  prefix: string;
  scopes: string[];
  revokedAt: string | null;
  lastUsedAt: string | null;
  expiresAt: string | null;
  rotatedAt: string | null;
  previousValidUntil: string | null;
  createdAt: string;
};
const serviceTokens = new Map<string, MockToken[]>([
  [
    "8a7b6c5d-3000-4000-8000-000000000001",
    [
      {
        id: "6c1b0e7a-1000-4000-8000-000000000001",
        name: "正式伺服器",
        prefix: "hsl_Xq3k9a",
        scopes: ["DIRECTORY"],
        revokedAt: null,
        lastUsedAt: iso(-3 * HOUR),
        expiresAt: iso(300 * 24 * HOUR),
        rotatedAt: null,
        previousValidUntil: null,
        createdAt: iso(-40 * 24 * HOUR),
      },
    ],
  ],
]);

/** 存取預覽, 登出所有人 and 服務權杖 of one route. */
async function accessToolsMock(
  route: Route,
  parts: string[],
  request: MockRequest,
  context: MockContext,
): Promise<MockReply> {
  const { method } = request;
  if (parts[1] === "access-preview" && method === "POST") {
    const input = (await request.json()) as { who: { email?: string }; path: string };
    const signedIn = Boolean(input.who.email);
    const member = input.who.email?.endsWith("@hsulab.test") ?? false;
    const staff = input.path.startsWith("/admin");
    const allowed = signedIn && (member || (!staff && route.accessPolicy.externals.enabled));
    return ok({
      outcome: !signedIn
        ? route.accessPolicy.mode === "PUBLIC"
          ? "allowed_anonymous"
          : "sign_in_required"
        : allowed
          ? "allowed"
          : "denied",
      identity: allowed,
      requirement: route.accessPolicy.mode,
      audience: staff ? "MEMBERS" : "ANY",
      rule: staff ? { id: "r-4", prefix: "/admin", methods: [] } : null,
      reasons: [
        staff ? "rule_matched" : "route_default",
        "requirement_sign_in",
        ...(signedIn
          ? member
            ? ["role_ok"]
            : staff
              ? ["audience_members_only"]
              : [route.accessPolicy.externals.enabled ? "guest_list" : "externals_off"]
          : []),
      ],
      subject: {
        kind: signedIn ? (member ? "member" : "guest") : "anonymous",
        name: member ? context.me.displayName : (input.who.email ?? null),
      },
    });
  }
  if (parts[1] === "sessions" && parts[2] === "revoke")
    return ok({ ok: true, members: 4, guests: 2 });
  if (parts[1] !== "service-tokens") return undefined;
  const list = serviceTokens.get(route.id) ?? [];
  serviceTokens.set(route.id, list);
  const view = (token: MockToken) => ({
    ...token,
    kind: "SERVICE",
    owner: null,
    routes: [{ id: route.id, name: route.name, hostname: hostOf(route) }],
    rateLimit: null,
    directoryRateLimit: null,
    useCount: token.lastUsedAt ? 128 : 0,
  });
  const secret = () => `hsl_${crypto.randomUUID().replaceAll("-", "")}`;
  if (parts.length === 2 && method === "GET") return ok({ items: list.map(view) });
  if (parts.length === 2 && method === "POST") {
    const input = (await request.json()) as {
      name: string;
      scopes: string[];
      expiresAt: string | null;
    };
    const token = secret();
    const created: MockToken = {
      id: crypto.randomUUID(),
      name: input.name,
      prefix: token.slice(0, 10),
      scopes: input.scopes,
      revokedAt: null,
      lastUsedAt: null,
      expiresAt: input.expiresAt,
      rotatedAt: null,
      previousValidUntil: null,
      createdAt: iso(),
    };
    list.unshift(created);
    return ok({ token, item: view(created) });
  }
  const token = list.find((item) => item.id === parts[2]);
  if (!token) return ok({ code: "not_found" }, 404);
  if (parts[3] === "rotate") {
    const value = secret();
    Object.assign(token, {
      prefix: value.slice(0, 10),
      rotatedAt: iso(),
      previousValidUntil: iso(HOUR),
    });
    return ok({ token: value, item: view(token) });
  }
  if (parts[3] === "revoke") {
    token.revokedAt = iso();
    return ok({ ok: true });
  }
  return undefined;
}
