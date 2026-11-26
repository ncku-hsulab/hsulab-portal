import { randomBytes } from "node:crypto";
import { routeHost, routeSuffixes, type Ingress } from "../app-routes/suffixes.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole, isRecentSignIn, sessionCookieName } from "../../lib/security.ts";
import { digestHex, TOKEN_PREFIX } from "../app-routes/gateway-access.ts";

const tokenRouteSchema = z
  .object({ id: z.uuid(), name: z.string(), hostname: z.string() })
  .openapi("AccessTokenRoute");
const accessTokenSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    prefix: z.string(),
    kind: z.enum(["PERSONAL", "SERVICE"]),
    owner: z.object({ id: z.uuid(), displayName: z.string(), username: z.string() }).nullable(),
    routes: z.array(tokenRouteSchema),
    rateLimit: z.number().int().nullable(),
    expiresAt: z.iso.datetime().nullable(),
    revokedAt: z.iso.datetime().nullable(),
    lastUsedAt: z.iso.datetime().nullable(),
    useCount: z.number().int(),
    createdAt: z.iso.datetime(),
  })
  .openapi("AccessToken");
const tokenListSchema = z
  .object({
    /** Routes a new token here may use: they accept tokens and the person may open them. */
    routes: z.array(tokenRouteSchema),
    items: z.array(accessTokenSchema),
  })
  .openapi("AccessTokenList");
const newTokenSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    routeIds: z.array(z.uuid()).min(1).max(50),
    /** Null never expires. */
    expiresAt: z.iso.datetime().nullable(),
  })
  .strict()
  .openapi("NewAccessToken");
const newServiceTokenSchema = newTokenSchema
  .extend({ rateLimit: z.number().int().min(1).max(100_000).nullable() })
  .strict()
  .openapi("NewServiceToken");
const createdTokenSchema = z
  .object({ token: z.string(), item: accessTokenSchema })
  .openapi("CreatedAccessToken");
const tokenLimitSchema = z
  .object({ rateLimit: z.number().int().min(1).max(100_000).nullable() })
  .strict()
  .openapi("AccessTokenLimit");
const idParam = z.object({ id: z.uuid() });

const tokenInclude = {
  owner: { select: { id: true, displayName: true, username: true } },
  routes: {
    select: {
      route: {
        select: {
          id: true,
          hostnameLabel: true,
          ingress: true,
          application: { select: { name: true } },
        },
      },
    },
  },
} as const;
type TokenRecord = Prisma.AccessTokenGetPayload<{ include: typeof tokenInclude }>;

/**
 * Access tokens for tools calling routed apps without single sign-on. Members create personal
 * tokens for routes they may open; admins also create service tokens and set rate limits.
 * The gateway checks tokens from memory; nothing here is on the request path.
 */
export function registerAccessTokenRoutes({ app, db, config, authenticate }: RouteContext): void {
  const suffixes = routeSuffixes(config);
  const errors = {
    400: json(errorSchema),
    401: json(errorSchema),
    403: json(errorSchema),
    404: json(errorSchema),
  };
  const cookie = sessionCookieName(config.PUBLIC_ORIGIN);
  const hostname = (route: { hostnameLabel: string; ingress: Ingress }) =>
    suffixes ? routeHost(suffixes, route.hostnameLabel, route.ingress) : route.hostnameLabel;
  const view = (record: TokenRecord) => ({
    id: record.id,
    name: record.name,
    prefix: record.prefix,
    kind: record.kind,
    owner: record.owner,
    routes: record.routes.map(({ route }) => ({
      id: route.id,
      name: route.application.name,
      hostname: hostname(route),
    })),
    rateLimit: record.rateLimit,
    expiresAt: record.expiresAt?.toISOString() ?? null,
    revokedAt: record.revokedAt?.toISOString() ?? null,
    lastUsedAt: record.lastUsedAt?.toISOString() ?? null,
    useCount: Number(record.useCount),
    createdAt: record.createdAt.toISOString(),
  });

  /** Routes that accept tokens on some path and, for a person, that they may open. */
  async function tokenRoutes(roles: string[] | null) {
    const routes = await db.appRoute.findMany({
      where: { rules: { some: { mode: { in: ["SSO_OR_TOKEN", "TOKEN"] } } } },
      orderBy: { hostnameLabel: "asc" },
      include: { application: { include: { roles: { include: { role: true } } } } },
    });
    return routes
      .filter(
        (route) =>
          roles === null ||
          route.access !== "SSO_ROLES" ||
          route.application.roles.some((rule) => roles.includes(rule.role.key)),
      )
      .map((route) => ({
        id: route.id,
        name: route.application.name,
        hostname: hostname(route),
      }));
  }

  async function signedIn(c: Context, admin: boolean) {
    const auth = await authenticate(getCookie(c, cookie));
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (admin && !hasAdminRole(auth))
      return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  async function create(
    actorId: string,
    input: z.infer<typeof newTokenSchema>,
    allowed: { id: string }[],
    kind: "PERSONAL" | "SERVICE",
    rateLimit: number | null,
  ) {
    const ids = [...new Set(input.routeIds)];
    if (!ids.every((id) => allowed.some((route) => route.id === id))) return null;
    if (input.expiresAt && new Date(input.expiresAt) <= new Date()) return null;
    const token = `${TOKEN_PREFIX}${randomBytes(32).toString("base64url")}`;
    const record = await db.$transaction(async (tx) => {
      const created = await tx.accessToken.create({
        data: {
          tokenHash: digestHex(token),
          prefix: token.slice(0, 10),
          name: input.name,
          kind,
          ownerId: kind === "PERSONAL" ? actorId : null,
          createdById: actorId,
          rateLimit,
          expiresAt: input.expiresAt ? new Date(input.expiresAt) : null,
          routes: { create: ids.map((routeId) => ({ routeId })) },
        },
        include: tokenInclude,
      });
      await tx.auditEvent.create({
        data: {
          actorId,
          action: "access_token.create",
          targetType: "access_token",
          targetId: created.id,
          outcome: "success",
          detail: { kind, routes: ids.length, expires: input.expiresAt ? "yes" : "never" },
        },
      });
      return created;
    });
    return { token, item: view(record) };
  }

  async function revoke(actorId: string, where: Prisma.AccessTokenWhereInput) {
    return db.$transaction(async (tx) => {
      const token = await tx.accessToken.findFirst({ where: { ...where, revokedAt: null } });
      if (!token) return false;
      await tx.accessToken.update({ where: { id: token.id }, data: { revokedAt: new Date() } });
      await tx.auditEvent.create({
        data: {
          actorId,
          action: "access_token.revoke",
          targetType: "access_token",
          targetId: token.id,
          outcome: "success",
        },
      });
      return true;
    });
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/access-tokens",
      responses: { 200: json(tokenListSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      const [routes, items] = await Promise.all([
        tokenRoutes(result.auth.roles),
        db.accessToken.findMany({
          where: { ownerId: result.auth.user.id, kind: "PERSONAL" },
          orderBy: { createdAt: "desc" },
          include: tokenInclude,
          take: 200,
        }),
      ]);
      return c.json({ routes, items: items.map(view) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/access-tokens",
      request: { body: json(newTokenSchema) },
      responses: { 200: json(createdTokenSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      if (!isRecentSignIn(result.auth.verifiedAt))
        return c.json({ error: "recent_login_required" }, 403);
      const created = await create(
        result.auth.user.id,
        c.req.valid("json"),
        await tokenRoutes(result.auth.roles),
        "PERSONAL",
        null,
      );
      return created ? c.json(created, 200) : c.json({ error: "invalid_token_request" }, 400);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/access-tokens/{id}/revoke",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, false);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      return (await revoke(result.auth.user.id, { id, ownerId: result.auth.user.id }))
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/access-tokens",
      responses: { 200: json(tokenListSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      const [routes, items] = await Promise.all([
        tokenRoutes(null),
        db.accessToken.findMany({
          orderBy: { createdAt: "desc" },
          include: tokenInclude,
          take: 500,
        }),
      ]);
      return c.json({ routes, items: items.map(view) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/access-tokens",
      request: { body: json(newServiceTokenSchema) },
      responses: { 200: json(createdTokenSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      if (!isRecentSignIn(result.auth.verifiedAt))
        return c.json({ error: "recent_login_required" }, 403);
      const { rateLimit, ...input } = c.req.valid("json");
      const created = await create(
        result.auth.user.id,
        input,
        await tokenRoutes(null),
        "SERVICE",
        rateLimit,
      );
      return created ? c.json(created, 200) : c.json({ error: "invalid_token_request" }, 400);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/access-tokens/{id}",
      request: { params: idParam, body: json(tokenLimitSchema) },
      responses: { 200: json(accessTokenSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const { rateLimit } = c.req.valid("json");
      const updated = await db.$transaction(async (tx) => {
        const changed = await tx.accessToken.updateMany({
          where: { id, revokedAt: null },
          data: { rateLimit },
        });
        if (changed.count !== 1) return null;
        await tx.auditEvent.create({
          data: {
            actorId: result.auth.user.id,
            action: "access_token.limit",
            targetType: "access_token",
            targetId: id,
            outcome: "success",
            detail: { rateLimit: rateLimit ?? "none" },
          },
        });
        return tx.accessToken.findUniqueOrThrow({ where: { id }, include: tokenInclude });
      });
      return updated ? c.json(view(updated), 200) : c.json({ error: "not_found" }, 404);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/access-tokens/{id}/revoke",
      request: { params: idParam },
      responses: { 200: json(okSchema), ...errors },
    }),
    async (c) => {
      const result = await signedIn(c, true);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      return (await revoke(result.auth.user.id, { id }))
        ? c.json({ ok: true as const }, 200)
        : c.json({ error: "not_found" }, 404);
    },
  );
}
