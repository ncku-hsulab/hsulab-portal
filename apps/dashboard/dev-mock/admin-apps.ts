/**
 * DEV ONLY. See admin.ts: the app catalog (應用目錄) and one app's pages: its SSO settings and
 * credentials, links, deletion preview, and the audit events 活動 reads.
 */
import {
  HOUR,
  iso,
  mockMine,
  mockSection,
  ok,
  type MockContext,
  type MockReply,
  type MockRequest,
} from "./admin-shared";
import { mockRouteApps, setRouteOwner } from "./admin-routes";
import { mockRoleOwner, mockRoles } from "./admin-roles";

/** 負責人: a person or a role (the API's AppOwner); never none. */
export type AppOwner =
  | { kind: "person"; id: string; name: string }
  | { kind: "role"; id: string; key: string; name: string };
type OwnerInput = { personId: string } | { roleId: string };

/** The owner picked, or null when no such person or role exists. */
function ownerOf(context: MockContext, owner: OwnerInput): AppOwner | null {
  if ("roleId" in owner) return mockRoleOwner(context, owner.roleId);
  const person = Object.values(context.people).find((item) => item.id === owner.personId);
  return person ? { kind: "person", id: person.id, name: person.name } : null;
}

type MockApp = Record<string, unknown> & { id: string; name: string; type: string };

const appId = (index: number) => `5d4c3b2a-1000-4000-8000-00000000000${index}`;
const linkId = (index: number) => `6e5d4c3b-2000-4000-8000-00000000000${index}`;

let apps: MockApp[] | null = null;
let categories = ["研究工具", "實驗室服務"];
const ssoVersions = new Map<string, number>();

function seed(context: MockContext): MockApp[] {
  const { me } = context;
  const lab = mockRoles(context).find((role) => role.key === "admin")!;
  const base = {
    description: "",
    category: "研究工具",
    managedBy: null,
    enabled: true,
    listed: true,
    requiresNasAccount: false,
    oidcClientId: null,
    roles: [] as string[],
    directoryRoles: ["member"],
    iconId: null,
    owner: { kind: "role", id: lab.id, key: lab.key, name: lab.name } as AppOwner,
    maintenance: null as { reason: string; alternativeUrl: string | null } | null,
    links: [] as unknown[],
    ssoApplicationId: null,
    routeApplicationId: null,
    linkable: false,
    favorite: false,
    lastOpenedAt: null,
    updatedAt: iso(-HOUR),
  };
  return [
    {
      ...base,
      id: appId(0),
      slug: "jupyter",
      name: "Jupyter",
      url: "https://notebook.example.test",
      type: "BOOKMARK",
      sortOrder: 0,
      favorite: true,
      lastOpenedAt: iso(-HOUR),
      owner: { kind: "person" as const, id: me.id, name: me.displayName },
      links: [
        { id: linkId(0), label: "區網", url: "http://10.70.1.20:8888", roles: [], iconGlyph: null },
        { id: linkId(1), label: "備用", url: "https://nb2.example.test", roles: ["admin"], iconGlyph: null },
      ],
    },
    {
      ...base,
      id: appId(1),
      slug: "gitlab",
      name: "GitLab",
      url: "https://git.example.test",
      type: "OIDC",
      category: "實驗室服務",
      oidcClientId: "gitlab",
      roles: ["member"],
      sortOrder: 1,
    },
    {
      ...base,
      id: appId(2),
      slug: "grafana",
      name: "Grafana",
      url: "https://grafana.example.test",
      type: "BOOKMARK",
      sortOrder: 2,
      maintenance: { reason: "升級中，預計 18:00 恢復", alternativeUrl: null },
    },
    {
      ...base,
      id: appId(3),
      slug: "wiki",
      name: "Wiki",
      url: "https://wiki.example.test",
      type: "SAML",
      enabled: false,
      roles: ["member"],
      sortOrder: 3,
    },
    {
      ...base,
      id: appId(4),
      slug: "wang-notes",
      name: "王小明的筆記",
      url: "https://notes.example.test",
      type: "BOOKMARK",
      category: "未分類",
      sortOrder: 4,
      owner: {
        kind: "role",
        id: "7e1f0c2a-4b3d-4e5f-8a6b-000000000001",
        key: "team:0a1b2c3d",
        name: "影像組",
      },
    },
    {
      ...base,
      id: appId(5),
      slug: "sample",
      name: "範例應用",
      url: "https://sample.example.test",
      type: "BOOKMARK",
      category: "未分類",
      sortOrder: 5,
    },
  ];
}

function ssoView(app: MockApp) {
  const version = ssoVersions.get(app.id) ?? 1;
  const host = "https://portal.example.test";
  const configured = app.slug !== "wiki";
  if (app.type === "SAML")
    return {
      version,
      source: configured ? "database" : "unconfigured",
      available: true,
      revoked: false,
      hasSecret: false,
      settings: configured
        ? { type: "SAML", spMetadata: "<EntityDescriptor …/>", nameId: "subject", encrypted: false }
        : null,
      issuer: host,
      discoveryUrl: null,
      jwksUrl: null,
      clientId: null,
      metadataUrl: `${host}/saml/${app.slug}/metadata`,
      entityId: `${host}/saml/${app.slug}`,
      ssoUrl: `${host}/saml/${app.slug}/sso`,
      certificatePem: "-----BEGIN CERTIFICATE-----\nMIIB…\n-----END CERTIFICATE-----",
      certificateFingerprint: "3F:A1:9C:…:7B",
      certificateExpiresAt: iso(300 * 24 * HOUR),
      metadataXml: "<EntityDescriptor …/>",
    };
  return {
    version,
    source: "database",
    available: true,
    revoked: false,
    hasSecret: true,
    settings: {
      type: "OIDC",
      redirectUris: [`${String(app.url)}/users/auth/openid_connect/callback`],
      postLogoutRedirectUris: [],
      authMethod: "client_secret_basic",
      pkceRequired: true,
      signingAlgorithm: "ES256",
      scopes: ["openid", "profile", "email"],
    },
    issuer: host,
    discoveryUrl: `${host}/.well-known/openid-configuration`,
    jwksUrl: `${host}/oidc/jwks`,
    clientId: app.oidcClientId,
    metadataUrl: null,
    entityId: null,
    ssoUrl: null,
    certificatePem: null,
    certificateFingerprint: null,
    certificateExpiresAt: null,
    metadataXml: null,
  };
}

const appEvents = () =>
  (
    [
      ["application.update", 1, "success", -20],
      ["application.sso.secret", 1, "success", -90],
      ["application.enable", 1, "success", -24 * 60],
      ["application.link.create", 0, "success", -50],
      ["application.create", 0, "success", -3 * 24 * 60],
      ["auth.login", null, "success", -5],
      ["app_route.update", null, "success", -40],
      ["user.create", null, "success", -120],
      ["auth.login", null, "failure", -300],
    ] as const
  ).map(([action, app, outcome, minutes], index) => ({
    id: `0b6d3c1a-0000-4000-8000-0000000001${String(index).padStart(2, "0")}`,
    actorId: null,
    actorName: index % 2 ? "林小華" : "王小明",
    action,
    targetType: app === null ? (action.startsWith("auth") ? "session" : "user") : "application",
    targetId: app === null ? null : appId(app),
    outcome,
    createdAt: iso(minutes * 60_000),
  }));

export async function adminAppsMock(
  request: MockRequest,
  context: MockContext,
): Promise<MockReply> {
  const { path, method } = request;
  apps ??= seed(context);
  if (path === "/admin/app-categories") return ok({ categories });
  // 活動 reads the unfiltered log page by page; filtered reads stay with server.ts.
  if (path === "/admin/audit" && [...request.url.searchParams.keys()].length === 0)
    return ok(appEvents());
  if (path === "/admin/apps" && method === "GET")
    return ok(
      [...apps, ...mockRouteApps(context)].map((app) => ({
        iconPreset: null,
        ...app,
        links: ((app.links ?? []) as Record<string, unknown>[]).map((link) => ({
          iconId: null,
          iconPreset: null,
          ...link,
        })),
        section: mockSection(app.category, app.owner as AppOwner),
        mine: mockMine(app.owner as AppOwner, context),
      })),
    );
  // 新增應用: a disabled draft owned by the creator (the PATCH after it sets 位置 and listing).
  if (path === "/admin/apps" && method === "POST") {
    const body = await request.json();
    const created: MockApp = {
      ...apps[0]!,
      id: crypto.randomUUID(),
      slug: String(body.slug),
      name: String(body.name),
      description: String(body.description ?? ""),
      category: String(body.category),
      type: String(body.type),
      url: String(body.url),
      enabled: false,
      listed: true,
      requiresNasAccount: body.slug === "nas",
      roles: (body.roles as string[]) ?? [],
      directoryRoles: (body.directoryRoles as string[]) ?? (body.roles as string[]) ?? [],
      sortOrder: 0,
      favorite: false,
      lastOpenedAt: null,
      maintenance: null,
      links: [],
      owner: { kind: "person" as const, id: context.me.id, name: context.me.displayName },
      updatedAt: iso(),
    };
    apps.push(created);
    return ok(created);
  }

  const parts = path.split("/").filter(Boolean);
  if (parts[0] !== "admin" || parts[1] !== "apps" || !parts[2]) return undefined;
  // 位置: the real server renumbers the section; the mock only says it did.
  if (parts[3] === "position" && method === "PUT") return ok({ ok: true });
  // 負責人: who the app may be handed to (active people who can use lab services).
  if (parts[3] === "owner-candidates") {
    const query = (request.url.searchParams.get("query") ?? "").toLowerCase();
    return ok({
      people: Object.values(context.people)
        .filter(
          (person) => !query || `${person.name} ${person.username}`.toLowerCase().includes(query),
        )
        .map(({ id, name, username }) => ({ id, name, username })),
      roles: mockRoles(context)
        .filter(
          (role) =>
            (role.team || role.key === "admin") &&
            (!query || role.name.toLowerCase().includes(query)),
        )
        .sort((a, b) => Number(a.team) - Number(b.team))
        .map((role) => ({
          id: role.id,
          key: role.key,
          name: role.name,
          members: role.people.length,
        })),
    });
  }
  const app = apps.find((item) => item.id === parts[2]);
  if (!app && !parts[3] && method === "PATCH") {
    const body = (await request.json()) as { owner?: OwnerInput };
    const next = body.owner && ownerOf(context, body.owner);
    if (next && setRouteOwner(parts[2], next))
      return ok(mockRouteApps(context).find((item) => item.id === parts[2]));
  }
  // Route entries (admin-routes.ts) answer their own writes.
  if (!app) return undefined;
  const touch = () => {
    app.updatedAt = iso();
    return ok({
      ...app,
      section: mockSection(app.category, app.owner as AppOwner),
      mine: mockMine(app.owner as AppOwner, context),
    });
  };
  const [, , , what, sub, op] = parts;

  if (!what && method === "PATCH") {
    const { owner, ...body } = await request.json();
    if (owner !== undefined) app.owner = ownerOf(context, owner as OwnerInput) ?? app.owner;
    Object.assign(app, body);
    if (typeof app.category === "string" && !categories.includes(app.category))
      categories = [...categories, app.category];
    return touch();
  }
  if (what === "enable" || what === "disable") {
    app.enabled = what === "enable";
    return ok({ ok: true });
  }
  if (what === "deletion")
    return ok({
      app: { id: app.id, slug: app.slug, name: app.name, type: app.type },
      route: null,
      linkedSignIn: null,
      signInFor: null,
      sso: app.type === "OIDC" || app.type === "SAML" ? { protocol: app.type } : null,
      links: (app.links as unknown[]).length,
      accessRoles: (app.roles as unknown[]).length,
      directoryRoles: (app.directoryRoles as unknown[]).length,
      preferences: 2,
      icon: app.iconId !== null,
      warnings: [],
    });
  if (what === "delete") {
    apps = apps.filter((item) => item !== app);
    return ok({ removalPending: false });
  }
  if (what === "sso") {
    if (!sub && method === "GET") return ok(ssoView(app));
    if (!sub && method === "PUT") {
      ssoVersions.set(app.id, (ssoVersions.get(app.id) ?? 1) + 1);
      const body = await request.json();
      return ok({ ...ssoView(app), settings: body.settings, source: "database" });
    }
    if (sub === "secret") return ok({ secret: "mock-secret-9f3a1c7e2b" });
    if (sub === "rotate" || sub === "revoke") {
      ssoVersions.set(app.id, (ssoVersions.get(app.id) ?? 1) + 1);
      if (sub === "revoke") app.enabled = false;
      return ok({ ...ssoView(app), revoked: sub === "revoke" });
    }
  }
  if (what === "links") {
    const links = app.links as { id: string; label: string; url: string; roles: string[] }[];
    if (!sub && method === "POST") {
      const body = await request.json();
      links.push({
        id: linkId(links.length + 5),
        label: String(body.label),
        url: String(body.url),
        roles: (body.roles as string[]) ?? [],
      });
      return touch();
    }
    if (sub === "order") {
      const body = await request.json();
      const ids = body.ids as string[];
      app.links = ids.map((id) => links.find((link) => link.id === id)).filter(Boolean);
      return touch();
    }
    const link = links.find((item) => item.id === sub);
    if (link && op === "delete") {
      app.links = links.filter((item) => item !== link);
      return ok({ ok: true });
    }
    if (link && method === "PATCH") {
      Object.assign(link, await request.json());
      return touch();
    }
  }
  if (what === "icon") return ok({ ok: true });
  return undefined;
}
