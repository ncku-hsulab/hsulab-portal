import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { isRecentlyVerified, json, type RouteContext } from "../../http/context.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { rateLimit, overLimit } from "../../lib/rate-limit.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { routeHost, routeSuffixes, type RouteSuffixes } from "./suffixes.ts";
import {
  ensurePrefix,
  prefixFormatProblem,
  prefixWildcards,
  type PrefixProblem,
} from "./personal-prefix.ts";
import type { createRouteChanges, PrefixMoveResult } from "./route-changes.ts";
import { HOSTNAME_LABEL } from "./gateway-config.ts";

/*
 * Personal addresses (個人網址) over the API: a member reads and changes their own prefix; an
 * administrator changes a member's prefix and releases a reserved one. The change itself is the
 * route service's movePrefix (one transaction, one gateway change). Routes under the prefix are
 * listed before the change, so the confirm sheet can say what moves.
 */

/** Prefix changes per person and day; a deliberate change, not a tight loop. */
const PREFIX_CHANGES = rateLimit("personal-prefix-change", 5, 24 * 60 * 60_000);

const prefixSchema = z
  .string()
  .min(1)
  .max(63)
  .regex(HOSTNAME_LABEL)
  .openapi({ description: "A DNS label: a-z, 0-9 and inner dashes, at most 63 characters." });

const changeBodySchema = z
  .object({
    /** The prefix to move to. */
    prefix: prefixSchema,
    /** The prefix the confirm sheet showed; a different current one answers 409. */
    expectedPrefix: prefixSchema,
  })
  .strict()
  .openapi("PersonalPrefixChange");

const previewQuerySchema = z.object({ prefix: prefixSchema });

const movedRouteSchema = z.object({
  id: z.uuid(),
  hostname: z.string(),
  newHostname: z.string(),
});

const personalPrefixSchema = z
  .object({
    prefix: z.string(),
    /** The zone suffixes the prefix lives under, e.g. `apps.hsulab.net`. */
    suffixes: z.array(z.string()),
    /** `*.<prefix>.<suffix>` for each suffix. */
    wildcards: z.array(z.string()),
    /** MEMBER routes on this prefix. */
    routes: z.number().int().nonnegative(),
  })
  .openapi("PersonalPrefix");

const previewSchema = z
  .object({
    from: z.string(),
    to: z.string(),
    /** Why the change is refused, or null when it can be made. */
    problem: z.string().nullable(),
    /** Every address that changes (old → new), including routes handed to someone else. */
    routes: z.array(movedRouteSchema),
  })
  .openapi("PersonalPrefixPreview");

const changedSchema = z
  .object({
    prefix: z.string(),
    from: z.string(),
    routes: z.array(movedRouteSchema),
    receipt: z.object({
      change: z.number().int().nullable(),
      configVersion: z.number().int().nullable(),
      generation: z.number().int(),
    }),
  })
  .openapi("PersonalPrefixChanged");

const adminOverviewSchema = z
  .object({
    /** Whether DNS records can be written (a Cloudflare token is configured). */
    dnsConfigured: z.boolean(),
    counts: z.object({
      pending: z.number().int(),
      ready: z.number().int(),
      error: z.number().int(),
    }),
    /** Prefixes whose last DNS attempt failed (the code says why, never a provider message). */
    errors: z.array(z.object({ prefix: z.string(), code: z.string(), at: z.string().nullable() })),
    /** Reserved prefixes: a deleted member's, kept so nobody else takes the name. */
    reserved: z.array(z.object({ prefix: z.string(), createdAt: z.string() })),
  })
  .openapi("PersonalPrefixOverview");

type Changes = ReturnType<typeof createRouteChanges>;

/** A prefix's problem for `to` (null when it may be taken), read without changing anything. */
async function previewProblem(
  db: Db,
  from: string,
  to: string,
): Promise<PrefixProblem | "prefix_unchanged" | null> {
  if (to === from) return "prefix_unchanged";
  const format = prefixFormatProblem(to);
  if (format) return format;
  const [held, lab, member] = await Promise.all([
    db.personalPrefix.findUnique({ where: { prefix: to }, select: { prefix: true } }),
    db.appRoute.findFirst({ where: { zone: "LAB", hostnameLabel: to }, select: { id: true } }),
    db.appRoute.findFirst({ where: { zone: "MEMBER", namespace: to }, select: { id: true } }),
  ]);
  if (lab) return "prefix_is_lab_label";
  if (held || member) return "prefix_taken";
  return null;
}

/** The MEMBER routes on a prefix, with the addresses they have now and would have. */
async function routesOn(db: Db, suffixes: RouteSuffixes | null, from: string, to: string) {
  const routes = await db.appRoute.findMany({
    where: { zone: "MEMBER", namespace: from },
    orderBy: { hostnameLabel: "asc" },
    select: { id: true, hostnameLabel: true, ingress: true, customHost: true, namespace: true },
  });
  return routes.map((route) => ({
    id: route.id,
    hostname: suffixes ? routeHost(suffixes, { ...route, zone: "MEMBER" }) : "",
    newHostname: suffixes ? routeHost(suffixes, { ...route, zone: "MEMBER", namespace: to }) : "",
  }));
}

function wildcardsOf(prefix: string, suffixes: RouteSuffixes | null) {
  return suffixes ? prefixWildcards(prefix, [suffixes.wan, suffixes.internal]) : [];
}

export function registerPersonalPrefixRoutes(
  { app, db, config, authenticateRequest }: RouteContext,
  changes: Changes,
): void {
  const suffixes = routeSuffixes(config);
  const suffixNames = suffixes ? [...new Set([suffixes.wan, suffixes.internal])] : [];

  /** Applies a change for `userId` and answers it; `actor` is the signed-in person. */
  async function applyChange(
    c: Parameters<typeof authenticateRequest>[0],
    actorId: string,
    admin: boolean,
    userId: string,
    input: { prefix: string; expectedPrefix: string },
  ) {
    const current = await ensurePrefix(db, userId);
    if (current !== input.expectedPrefix) return c.json({ error: "prefix_changed" as const }, 409);
    if (!admin && (await overLimit(db, PREFIX_CHANGES, actorId)))
      return c.json({ error: "rate_limited" as const }, 429);
    const result: PrefixMoveResult = await changes.movePrefix(
      { id: actorId, source: "WEB", admin },
      userId,
      input.prefix,
    );
    if (!result.ok) {
      if (result.kind === "invalid")
        return c.json({ error: result.problem }, result.problem === "prefix_taken" ? 409 : 400);
      if (result.kind === "not_found") return c.json({ error: "not_found" as const }, 404);
      return c.json(
        {
          error: "gateway_config_invalid" as const,
          problem: result.problem,
          routeId: result.routeId,
        },
        422,
      );
    }
    return c.json(
      {
        prefix: result.to,
        from: result.from,
        routes: result.moved,
        receipt: result.receipt,
      },
      200,
    );
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/personal-prefix",
      responses: {
        200: json(personalPrefixSchema),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const prefix = await ensurePrefix(db, auth.user.id);
      const routes = await db.appRoute.count({ where: { zone: "MEMBER", namespace: prefix } });
      return c.json(
        {
          prefix,
          suffixes: suffixNames,
          wildcards: wildcardsOf(prefix, suffixes),
          routes,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/personal-prefix/preview",
      request: { query: previewQuerySchema },
      responses: {
        200: json(previewSchema),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const from = await ensurePrefix(db, auth.user.id);
      const to = c.req.valid("query").prefix;
      return c.json(
        {
          from,
          to,
          problem: await previewProblem(db, from, to),
          routes: await routesOn(db, suffixes, from, to),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/me/personal-prefix",
      request: { body: json(changeBodySchema) },
      responses: {
        200: json(changedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        422: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      return applyChange(c, auth.user.id, false, auth.user.id, c.req.valid("json"));
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}/personal-prefix",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(personalPrefixSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const user = await db.user.findUnique({ where: { id }, select: { id: true } });
      if (!user) return c.json({ error: "not_found" }, 404);
      const prefix = await ensurePrefix(db, id);
      const routes = await db.appRoute.count({ where: { zone: "MEMBER", namespace: prefix } });
      return c.json(
        { prefix, suffixes: suffixNames, wildcards: wildcardsOf(prefix, suffixes), routes },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}/personal-prefix/preview",
      request: { params: z.object({ id: z.uuid() }), query: previewQuerySchema },
      responses: {
        200: json(previewSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { id } = c.req.valid("param");
      const user = await db.user.findUnique({ where: { id }, select: { id: true } });
      if (!user) return c.json({ error: "not_found" }, 404);
      const from = await ensurePrefix(db, id);
      const to = c.req.valid("query").prefix;
      return c.json(
        {
          from,
          to,
          problem: await previewProblem(db, from, to),
          routes: await routesOn(db, suffixes, from, to),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/users/{id}/personal-prefix",
      request: { params: z.object({ id: z.uuid() }), body: json(changeBodySchema) },
      responses: {
        200: json(changedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        422: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const { id } = c.req.valid("param");
      const user = await db.user.findUnique({ where: { id }, select: { id: true } });
      if (!user) return c.json({ error: "not_found" }, 404);
      return applyChange(c, auth.user.id, true, id, c.req.valid("json"));
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/personal-prefixes",
      responses: {
        200: json(adminOverviewSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const [rows, errors, reserved] = await Promise.all([
        db.personalPrefix.groupBy({ by: ["dnsState"], _count: { _all: true } }),
        db.personalPrefix.findMany({
          where: { dnsErrorCode: { not: null } },
          orderBy: { dnsErrorAt: "desc" },
          take: 50,
          select: { prefix: true, dnsErrorCode: true, dnsErrorAt: true },
        }),
        db.personalPrefix.findMany({
          where: { userId: null },
          orderBy: { prefix: "asc" },
          select: { prefix: true, createdAt: true },
        }),
      ]);
      const count = (state: "PENDING" | "READY" | "ERROR") =>
        rows.find((row) => row.dnsState === state)?._count._all ?? 0;
      return c.json(
        {
          dnsConfigured: Boolean(config.CLOUDFLARE_DNS_TOKEN && suffixes),
          counts: { pending: count("PENDING"), ready: count("READY"), error: count("ERROR") },
          errors: errors.map((row) => ({
            prefix: row.prefix,
            code: row.dnsErrorCode ?? "",
            at: row.dnsErrorAt?.toISOString() ?? null,
          })),
          reserved: reserved.map((row) => ({
            prefix: row.prefix,
            createdAt: row.createdAt.toISOString(),
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/personal-prefixes/{prefix}/release",
      request: { params: z.object({ prefix: prefixSchema }) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const { prefix } = c.req.valid("param");
      const result = await changes.releaseReserved(
        { id: auth.user.id, source: "WEB", admin: true },
        prefix,
      );
      if (!result.ok)
        return c.json(
          {
            error: result.kind === "not_found" ? ("not_found" as const) : ("prefix_taken" as const),
          },
          result.kind === "not_found" ? 404 : 409,
        );
      return c.json({ ok: true as const }, 200);
    },
  );
}
