/**
 * DEV ONLY. See admin.ts: 應用路由 for the console (routes, networks, gateways, sync), one
 * route's saves, history and revert, probing a target, and deleting a route or a network.
 * State lives in memory, so a save shows up on the next read; restarting the mock resets it.
 */
import { HOUR, iso, ok, type MockContext, type MockReply, type MockRequest } from "./admin-shared";

type Rule = { id: string; prefix: string; methods: string[]; mode: string };
type Route = {
  id: string;
  revision: number;
  applicationId: string;
  name: string;
  hostnameLabel: string;
  ingress: "INTERNAL" | "WAN";
  upstream: { scheme: string; host: string; port: number; insecure: boolean } | null;
  machine: {
    machineId: string;
    service: string;
    mode: string;
    directCandidate: string | null;
  } | null;
  enabled: boolean;
  access: string;
  accessRoles: string[];
  sourceAllowlist: string[];
  listed: boolean;
  directoryRoles: string[];
  category: string;
  rules: Rule[];
  tokenHeader: string | null;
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
const hostOf = (route: Pick<Route, "hostnameLabel" | "ingress">) =>
  `${route.hostnameLabel}.${route.ingress === "WAN" ? SUFFIX : INTERNAL_SUFFIX}`;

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
    access: "SSO_ROLES",
    accessRoles: ["member"],
    sourceAllowlist: ["140.116.0.0/16"],
    listed: true,
    directoryRoles: ["member"],
    category: "研究工具",
    rules: [
      { id: "r-1", prefix: "/api", methods: [], mode: "SSO_OR_TOKEN" },
      { id: "r-2", prefix: "/static", methods: ["GET", "HEAD"], mode: "PUBLIC" },
    ],
    tokenHeader: null,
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
    access: "SSO",
    accessRoles: [],
    sourceAllowlist: [],
    listed: true,
    directoryRoles: ["member"],
    category: "研究工具",
    rules: [{ id: "r-3", prefix: "/api", methods: [], mode: "TOKEN" }],
    tokenHeader: "X-Api-Key",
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
    access: "PUBLIC",
    accessRoles: [],
    sourceAllowlist: [],
    listed: false,
    directoryRoles: [],
    category: "實驗室服務",
    rules: [],
    tokenHeader: null,
    lease: null,
    updatedAt: iso(-9 * 24 * HOUR),
  },
];

let networks = [
  { id: "n-1", cidr: "10.70.0.0/16", label: "實驗室內網", routes: 2 },
  { id: "n-2", cidr: "140.116.0.0/16", label: "校內", routes: 0 },
];

let configVersion = 12;
let generation = 7;

const snapshotOf = (route: Route) => ({
  v: 1,
  name: route.name,
  hostnameLabel: route.hostnameLabel,
  ingress: route.ingress,
  upstream: route.upstream,
  machine: route.machine && {
    machineId: route.machine.machineId,
    service: route.machine.service,
    mode: route.machine.mode,
  },
  enabled: route.enabled,
  access: route.access,
  accessRoles: route.accessRoles,
  sourceAllowlist: route.sourceAllowlist,
  listed: route.listed,
  directoryRoles: route.directoryRoles,
  category: route.category,
  rules: route.rules.map(({ prefix, methods, mode }) => ({ prefix, methods, mode })),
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
      },
      {
        agentId: "gw-hsinchu-2",
        online: true,
        appliedVersion: configVersion,
        accessGeneration: generation,
        lastSeenAt: iso(-25_000),
        lastError: null,
        routeErrors: sinceRoute ? [] : [{ routeId: routes[1]!.id, code: "direct_unavailable" }],
      },
      {
        agentId: "gw-backup",
        online: false,
        appliedVersion: configVersion - 1,
        accessGeneration: generation - 1,
        lastSeenAt: iso(-3 * HOUR),
        lastError: null,
        routeErrors: [],
      },
    ],
    notServed: [],
  };
}

const routeJson = (route: Route) => ({ ...route, hostname: hostOf(route) });
const saved = (route: Route) => ({
  ...routeJson(route),
  receipt: { revision: route.revision, configVersion, generation },
});

/** Each route's entry in 應用目錄 (managedBy app-route), for admin-apps.ts to list. */
export function mockRouteApps(context: MockContext) {
  return routes.map((route, index) => ({
    id: route.applicationId,
    slug: route.hostnameLabel,
    name: route.name,
    description: "",
    category: route.category,
    url: `https://${hostOf(route)}`,
    type: route.access === "PUBLIC" ? "BOOKMARK" : "FORWARD_AUTH",
    managedBy: "app-route",
    enabled: route.enabled,
    listed: route.listed,
    oidcClientId: null,
    roles: route.accessRoles,
    directoryRoles: route.directoryRoles,
    sortOrder: 10 + index,
    iconId: null,
    owner: { id: context.me.id, name: context.me.displayName },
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
      wanAddress: "203.0.113.10",
      wanConfigured: true,
      allowAnyUpstream: false,
      suffix: SUFFIX,
      internalSuffix: INTERNAL_SUFFIX,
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
      })),
      sync: sync(),
    });
  if (parts.length === 0 && method === "POST") {
    const input = (await request.json()) as Partial<Route>;
    const route: Route = {
      ...(input as Route),
      id: crypto.randomUUID(),
      applicationId: crypto.randomUUID(),
      revision: 1,
      rules: [],
      tokenHeader: null,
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
    const { expectedRevision: _, ...changes } = await request.json();
    save(route, changes as Partial<Route>, context);
    return ok(saved(route));
  }
  if (parts[1] === "history") return ok({ revisions: historyOf(route, context), nextCursor: null });
  if (parts[1] === "revert") {
    const { toRevision } = (await request.json()) as { toRevision: number };
    const target = historyOf(route, context).find((item) => item.revision === toRevision);
    if (!target) return ok({ code: "revision_not_found" }, 404);
    const { v: _, ...snapshot } = target.snapshot;
    save(route, snapshot as Partial<Route>, context, "REVERT");
    return ok(saved(route));
  }
  if (parts[1] === "delete") {
    routes = routes.filter((item) => item.id !== route.id);
    configVersion += 1;
    return ok({ ok: true, removalPending: false });
  }
  return undefined;
}
