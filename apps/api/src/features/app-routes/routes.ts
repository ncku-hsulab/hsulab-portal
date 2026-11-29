import { createHash, timingSafeEqual } from "node:crypto";
import { routeHost, routeSuffixes } from "./suffixes.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { isTransactionWriteConflict } from "../../lib/db.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  canManageApp,
  canUseLabServices,
  manageableAppsWhere,
  requireAppAccess,
} from "../admin/app-access.ts";
import { deleteApplicationRecord } from "./sso-link.ts";
import { goneReason, leaseColumns, TEMPORARY_LEASE_MS } from "./leases.ts";
import { publishDeletion } from "./removals.ts";
import {
  agentConfigSchema,
  agentReportSchema,
  appRouteInputSchema,
  appRouteLeaseSchema,
  appRouteSchema,
  appRoutesOverviewSchema,
  deleteAppRouteSchema,
  networkInputSchema,
  publishedSchema,
  publishSchema,
  routeDeletedSchema,
  routeGoneSchema,
  updateAppRouteSchema,
  upstreamNetworkSchema,
} from "./contracts.ts";
import {
  canonicalJson,
  cidrContains as cidrHas,
  gatewayConfigSchema,
  legacyConfig,
  networkProblem,
  parseCidr,
  signConfig,
} from "./gateway-config.ts";
import { gatewayAgentUnhealthy } from "../notifications/catalog.ts";
import { AGENT_ONLINE_MS, registerProbeRoutes } from "./probe.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import {
  applicationData,
  checkRouteInput,
  desiredConfig,
  gatewayChanges,
  latestPublished,
  nextConfig,
  othersPending,
  pendingChangeOwners,
  routeInclude,
  routeView,
  ruleRows,
  type RouteInput,
} from "./store.ts";

// A replaced agent pod stops reporting; its row goes once a healthy agent has reported for an hour.
const AGENT_REPORT_RETENTION_MS = 60 * 60 * 1000;
const idParam = z.object({ id: z.uuid() });
const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Apps gateway: members manage routes of their own apps and admins manage all of them, `<label>.<suffix>` routes to approved public/private IPs, with an
 * on/off switch, access mode (public, any account, roles), client allowlist and Portal
 * listing, then publish a signed version that the gateway agent pulls and applies.
 */
export function registerAppRouteRoutes(context: RouteContext): void {
  const { app, db, config, authenticateRequest } = context;
  const suffixes = routeSuffixes(config);
  const publishable = Boolean(
    suffixes && config.GATEWAY_CONFIG_SIGNING_KEY && config.GATEWAY_AGENT_TOKEN,
  );
  const wanConfigured = Boolean(config.GATEWAY_WAN_ENABLED && config.GATEWAY_WAN_ADDRESS);
  const portalHost = new URL(config.PUBLIC_ORIGIN).hostname;

  async function admin(c: Context) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!hasAdminRole(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  /** Members and admins; each route below still checks the app's owner. */
  async function manager(c: Context) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!canUseLabServices(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  /** The route when this person may manage its app; null answers 404. */
  async function manageableRoute(
    tx: Prisma.TransactionClient | typeof db,
    auth: Parameters<typeof manageableAppsWhere>[0],
    id: string,
  ) {
    const route = await tx.appRoute.findFirst({
      where: { id, application: manageableAppsWhere(auth) },
      include: routeInclude,
    });
    return route && canManageApp(config, auth, route.application) ? route : null;
  }

  const audit = (
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetId: string,
    detail?: Prisma.InputJsonValue,
  ) =>
    tx.auditEvent.create({
      data: {
        actorId,
        action,
        targetType: "app_route",
        targetId,
        outcome: "success",
        ...(detail ? { detail } : {}),
      },
    });

  const newRoleLinks = (keys: string[]) => ({
    create: keys.map((key) => ({ role: { connect: { key } } })),
  });
  // Replaces the existing links on update.
  const roleLinks = (keys: string[]) => ({ deleteMany: {}, ...newRoleLinks(keys) });

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes",
      responses: {
        200: json(appRoutesOverviewSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const { auth } = result;
      const isAdmin = hasAdminRole(auth);
      const [roles, networks, routes, published, reports] = await Promise.all([
        db.role.findMany({ orderBy: { key: "asc" }, select: { key: true, label: true } }),
        db.upstreamNetwork.findMany({ orderBy: { cidr: "asc" } }),
        db.appRoute.findMany({
          where: { application: manageableAppsWhere(auth) },
          orderBy: { hostnameLabel: "asc" },
          include: routeInclude,
        }),
        latestPublished(db),
        db.gatewayAgentReport.findMany({ orderBy: { agentId: "asc" } }),
      ]);
      const desired = suffixes
        ? await desiredConfig(db, suffixes, config.GATEWAY_ALLOW_ANY_UPSTREAM)
        : null;
      const allChanges = desired ? gatewayChanges(published?.config ?? null, desired) : [];
      const owners = isAdmin ? null : await pendingChangeOwners(db, allChanges);
      const changes = owners
        ? allChanges.filter((change) => owners.get(change.routeId) === auth.user.id)
        : allChanges;
      const now = Date.now();
      return c.json(
        {
          configured: publishable,
          wanAddress: config.GATEWAY_WAN_ADDRESS ?? null,
          wanConfigured,
          allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
          // Gateway-wide; for members it is part of othersPending.
          upstreamPolicyChanged:
            isAdmin &&
            (published?.config.allowAnyUpstream ?? false) !== config.GATEWAY_ALLOW_ANY_UPSTREAM,
          suffix: suffixes?.wan ?? null,
          internalSuffix: suffixes?.internal ?? null,
          roles,
          networks: networks.map((network) => ({
            id: network.id,
            cidr: network.cidr,
            label: network.label,
            routes: routes.filter((route) => {
              const parsed = parseCidr(network.cidr);
              return parsed ? cidrHas(parsed, route.upstreamHost) : false;
            }).length,
          })),
          routes: routes.map((route) => routeView(route, suffixes)),
          published: published
            ? { version: published.version, publishedAt: published.createdAt.toISOString() }
            : null,
          changes,
          othersPending:
            !isAdmin && desired
              ? await othersPending(db, published?.config ?? null, desired, auth.user.id)
              : false,
          gateways: reports.map((report) => ({
            agentId: report.agentId,
            appliedVersion: report.appliedVersion,
            lastSeenAt: report.lastSeenAt.toISOString(),
            lastError: report.lastError,
            certificateNotAfter: report.certificateNotAfter?.toISOString() ?? null,
            online: now - report.lastSeenAt.getTime() < AGENT_ONLINE_MS,
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes",
      request: { body: json(appRouteInputSchema) },
      responses: {
        200: json(appRouteSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      if (!suffixes) return c.json({ error: "gateway_not_configured" }, 400);
      const input = c.req.valid("json");
      const checked = await checkRouteInput(db, input, {
        suffixes,
        portalHost,
        blocked: config.GATEWAY_BLOCKED_CIDRS,
        allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
      });
      if ("problem" in checked) return c.json({ error: checked.problem }, 400);
      try {
        const created = await db.$transaction(async (tx) => {
          const application = await tx.application.create({
            data: {
              ...applicationData(input, suffixes),
              slug: `route-${input.hostnameLabel}`,
              ownerId: result.auth.user.id,
              roles: newRoleLinks(input.accessRoles),
              directoryRoles: newRoleLinks(input.directoryRoles),
            },
          });
          const route = await tx.appRoute.create({
            data: {
              hostnameLabel: input.hostnameLabel,
              ingress: input.ingress,
              upstreamScheme: input.upstream.scheme,
              upstreamHost: input.upstream.host,
              upstreamPort: input.upstream.port,
              upstreamInsecure: input.upstream.scheme === "https" && input.upstream.insecure,
              enabled: input.enabled,
              access: input.access,
              sourceAllowlist: checked.sourceAllowlist,
              tokenHeader: input.tokenHeader ?? null,
              rules: { create: ruleRows(input).create },
              applicationId: application.id,
              ...leaseColumns(input.lease, input.leaseDevice),
            },
            include: routeInclude,
          });
          await audit(tx, result.auth.user.id, "app_route.create", route.id, {
            hostname: routeHost(suffixes, input.hostnameLabel, input.ingress),
            ...(route.leaseKind ? { lease: route.leaseKind, device: route.leaseDevice } : {}),
          });
          return route;
        });
        return c.json(routeView(created, suffixes), 200);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "hostname_exists" }, 409);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/app-routes/{id}",
      request: { params: idParam, body: json(updateAppRouteSchema) },
      responses: {
        200: json(appRouteSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      if (!suffixes) return c.json({ error: "gateway_not_configured" }, 400);
      const { id } = c.req.valid("param");
      const { expectedRevision, ...patch } = c.req.valid("json");
      const existing = await manageableRoute(db, result.auth, id);
      if (!existing) return c.json({ error: "not_found" }, 404);
      if (existing.revision !== expectedRevision)
        return c.json({ error: "route_revision_conflict" }, 409);
      const current = routeView(existing, suffixes);
      // Toggles send one field; the whole result is validated as if it were new.
      const input: RouteInput = {
        name: patch.name ?? current.name,
        hostnameLabel: patch.hostnameLabel ?? current.hostnameLabel,
        ingress: patch.ingress ?? current.ingress,
        upstream: patch.upstream ?? current.upstream,
        enabled: patch.enabled ?? current.enabled,
        access: patch.access ?? current.access,
        accessRoles: patch.accessRoles ?? current.accessRoles,
        sourceAllowlist: patch.sourceAllowlist ?? current.sourceAllowlist,
        listed: patch.listed ?? current.listed,
        directoryRoles: patch.directoryRoles ?? current.directoryRoles,
        category: patch.category ?? current.category,
        rules: patch.rules ?? current.rules,
        tokenHeader: patch.tokenHeader !== undefined ? patch.tokenHeader : current.tokenHeader,
      };
      const checked = await checkRouteInput(db, input, {
        suffixes,
        portalHost,
        blocked: config.GATEWAY_BLOCKED_CIDRS,
        allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
      });
      if ("problem" in checked) return c.json({ error: checked.problem }, 400);
      try {
        const updated = await db.$transaction(async (tx) => {
          const bumped = await tx.appRoute.updateMany({
            where: { id, revision: expectedRevision },
            data: {
              hostnameLabel: input.hostnameLabel,
              ingress: input.ingress,
              upstreamScheme: input.upstream.scheme,
              upstreamHost: input.upstream.host,
              upstreamPort: input.upstream.port,
              upstreamInsecure: input.upstream.scheme === "https" && input.upstream.insecure,
              enabled: input.enabled,
              access: input.access,
              sourceAllowlist: checked.sourceAllowlist,
              revision: { increment: 1 },
            },
          });
          if (bumped.count !== 1) return null;
          await tx.appRoute.update({
            where: { id },
            data: { tokenHeader: input.tokenHeader ?? null, rules: ruleRows(input) },
          });
          await tx.application.update({
            where: { id: existing.applicationId },
            data: {
              ...applicationData(input, suffixes),
              slug: `route-${input.hostnameLabel}`,
              roles: roleLinks(input.accessRoles),
              directoryRoles: roleLinks(input.directoryRoles),
            },
          });
          await audit(tx, result.auth.user.id, "app_route.update", id, {
            fields: Object.keys(patch),
          });
          return tx.appRoute.findUniqueOrThrow({ where: { id }, include: routeInclude });
        });
        return updated
          ? c.json(routeView(updated, suffixes), 200)
          : c.json({ error: "route_revision_conflict" }, 409);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "hostname_exists" }, 409);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/delete",
      description:
        "Deletes the route and its entry. A linked sign-in app stays (unlinked) unless deleteSso is set; deleting it needs the right to manage that app too. The removal takes effect at once: it alone is published on top of the last published configuration, leaving other pending changes unpublished.",
      request: { params: idParam, body: json(deleteAppRouteSchema) },
      responses: {
        200: json(routeDeletedSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const { deleteSso } = c.req.valid("json");
      const outcome = await db.$transaction(async (tx) => {
        const route = await manageableRoute(tx, result.auth, id);
        if (!route) return { outcome: "not_found" } as const;
        const sso =
          deleteSso && route.ssoApplicationId
            ? await requireAppAccess(tx, config, result.auth, route.ssoApplicationId)
            : null;
        if (deleteSso && route.ssoApplicationId && !sso)
          return { outcome: "sso_not_manageable" } as const;
        await tx.appRoute.delete({ where: { id } });
        // Its sign-in codes, roles and preferences go with the application.
        await deleteApplicationRecord(tx, route.application);
        if (sso) {
          await deleteApplicationRecord(tx, sso);
          await tx.auditEvent.create({
            data: {
              actorId: result.auth.user.id,
              action: "application.delete",
              targetType: "application",
              targetId: sso.id,
              outcome: "success",
              detail: { slug: sso.slug, withRoute: id },
            },
          });
        }
        // The owner is kept so the owner can still publish the removal.
        await audit(tx, result.auth.user.id, "app_route.delete", id, {
          hostname: route.hostnameLabel,
          ownerId: route.application.ownerId,
          ...(route.ssoApplicationId
            ? { ssoApplicationId: route.ssoApplicationId, ssoDeleted: Boolean(sso) }
            : {}),
          ...(route.leaseKind ? { lease: route.leaseKind } : {}),
        });
        return { outcome: "removed" } as const;
      });
      if (outcome.outcome === "removed") {
        const published = await publishDeletion(db, config, id, result.auth.user.id);
        return c.json({ ok: true as const, ...published }, 200);
      }
      return outcome.outcome === "not_found"
        ? c.json({ error: "not_found" }, 404)
        : c.json({ error: "sso_not_manageable" }, 403);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/heartbeat",
      description: `Keeps a leased route alive and records when its computer was last seen. A TEMPORARY lease is extended to ${TEMPORARY_LEASE_MS / 1000} s from now. 410 means the route was deleted (on the web, by a CLI, or because its lease expired), so the caller must stop rather than create it again; 409 not_leased means it is no longer leased.`,
      request: { params: idParam },
      responses: {
        200: json(appRouteLeaseSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        410: json(routeGoneSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const route = await manageableRoute(db, result.auth, id);
      if (!route) {
        const reason = await goneReason(db, id, {
          userId: result.auth.user.id,
          isAdmin: hasAdminRole(result.auth),
        });
        return reason
          ? c.json({ error: "route_deleted" as const, reason }, 410)
          : c.json({ error: "not_found" }, 404);
      }
      if (!route.leaseKind) return c.json({ error: "not_leased" }, 409);
      const now = new Date();
      // Conditional, so a heartbeat never revives a lease that expired a moment ago.
      const updated = await db.appRoute.updateMany({
        where: {
          id,
          leaseKind: route.leaseKind,
          ...(route.leaseKind === "TEMPORARY" ? { leaseExpiresAt: { gte: now } } : {}),
        },
        data: {
          lastSeenAt: now,
          ...(route.leaseKind === "TEMPORARY"
            ? { leaseExpiresAt: new Date(now.getTime() + TEMPORARY_LEASE_MS) }
            : {}),
        },
      });
      if (updated.count !== 1)
        return c.json({ error: "route_deleted" as const, reason: "lease_expired" as const }, 410);
      const fresh = await db.appRoute.findUniqueOrThrow({ where: { id } });
      return c.json(
        {
          kind: route.leaseKind,
          expiresAt: fresh.leaseExpiresAt?.toISOString() ?? null,
          lastSeenAt: fresh.lastSeenAt?.toISOString() ?? null,
          device: fresh.leaseDevice,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/networks",
      request: { body: json(networkInputSchema) },
      responses: {
        200: json(upstreamNetworkSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const input = c.req.valid("json");
      const network = parseCidr(input.cidr);
      if (!network) return c.json({ error: "invalid_cidr" }, 400);
      if (networkProblem(network)) return c.json({ error: "network_blocked" }, 400);
      try {
        const created = await db.$transaction(async (tx) => {
          const row = await tx.upstreamNetwork.create({
            data: { cidr: network.text, label: input.label },
          });
          await tx.auditEvent.create({
            data: {
              actorId: result.auth.user.id,
              action: "app_route.network.add",
              targetType: "upstream_network",
              targetId: row.id,
              outcome: "success",
              detail: { cidr: network.text },
            },
          });
          return row;
        });
        return c.json({ id: created.id, cidr: created.cidr, label: created.label, routes: 0 }, 200);
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "network_exists" }, 409);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/networks/{id}/delete",
      request: { params: idParam },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const outcome = await db.$transaction(
        async (tx) => {
          const network = await tx.upstreamNetwork.findUnique({ where: { id } });
          if (!network) return "not_found" as const;
          const parsed = parseCidr(network.cidr);
          const routes = await tx.appRoute.findMany({ select: { upstreamHost: true } });
          // A route must never point outside the approved networks, even briefly.
          if (parsed && routes.some((route) => cidrHas(parsed, route.upstreamHost)))
            return "network_in_use" as const;
          await tx.upstreamNetwork.delete({ where: { id } });
          await tx.auditEvent.create({
            data: {
              actorId: result.auth.user.id,
              action: "app_route.network.remove",
              targetType: "upstream_network",
              targetId: id,
              outcome: "success",
              detail: { cidr: network.cidr },
            },
          });
          return "removed" as const;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      if (outcome === "removed") return c.json({ ok: true as const }, 200);
      return outcome === "not_found"
        ? c.json({ error: "not_found" }, 404)
        : c.json({ error: "network_in_use" }, 409);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/publish",
      description:
        "Publishes the whole desired configuration. Members may publish only when every pending change belongs to their own apps; otherwise 409 others_pending.",
      request: { body: json(publishSchema) },
      responses: {
        200: json(publishedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      const isAdmin = hasAdminRole(result.auth);
      if (!publishable || !suffixes || !config.GATEWAY_CONFIG_SIGNING_KEY)
        return c.json({ error: "gateway_not_configured" }, 400);
      const signingKey = config.GATEWAY_CONFIG_SIGNING_KEY;
      const { expectedVersion } = c.req.valid("json");
      try {
        const published = await db.$transaction(
          async (tx) => {
            const latest = await latestPublished(tx);
            // Two admins publishing at once: the second must look again first.
            if ((latest?.version ?? null) !== expectedVersion) return null;
            const desired = await desiredConfig(tx, suffixes, config.GATEWAY_ALLOW_ANY_UPSTREAM);
            // Same snapshot as the version check, so nobody else's change slips in.
            if (
              !isAdmin &&
              (await othersPending(tx, latest?.config ?? null, desired, result.auth.user.id))
            )
              throw new Error("others_pending");
            if (!wanConfigured && desired.routes.some((route) => route.ingress === "WAN"))
              throw new Error("wan_ingress_not_configured");
            const version = (latest?.version ?? 0) + 1;
            const body = canonicalJson(nextConfig(desired, version, config.GATEWAY_BLOCKED_CIDRS));
            await tx.gatewayConfigVersion.create({
              data: {
                version,
                body,
                signature: signConfig(body, signingKey),
                publishedBy: result.auth.user.id,
              },
            });
            await tx.auditEvent.create({
              data: {
                actorId: result.auth.user.id,
                action: "gateway.publish",
                targetType: "gateway_config",
                targetId: String(version),
                outcome: "success",
              },
            });
            return { version, routes: (JSON.parse(body) as { routes: unknown[] }).routes.length };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        return published
          ? c.json(published, 200)
          : c.json({ error: "gateway_version_conflict" }, 409);
      } catch (error) {
        if (error instanceof Error && error.message === "wan_ingress_not_configured")
          return c.json({ error: "wan_ingress_not_configured" }, 400);
        if (error instanceof Error && error.message === "others_pending")
          return c.json({ error: "others_pending" }, 409);
        if (isTransactionWriteConflict(error))
          return c.json({ error: "gateway_version_conflict" }, 409);
        if (error instanceof Error && error.message.startsWith("Gateway configuration rejected"))
          return c.json({ error: "gateway_config_invalid" }, 400);
        throw error;
      }
    },
  );

  // ── Gateway agent (bearer token; no cookies, so no browser can call these) ──

  function agentAllowed(c: Context): boolean {
    const token = config.GATEWAY_AGENT_TOKEN;
    const header = c.req.header("authorization") ?? "";
    if (!token || !header.startsWith("Bearer ")) return false;
    return timingSafeEqual(digest(header.slice(7)), digest(token));
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/gateway-agent/config",
      description:
        "Deprecated, kept for one release: the latest configuration in format 1 for agents of the previous release. Current agents follow `/api/v1/gateway-agent/stream`.",
      request: {
        // Checked after authentication; anything but a version number is ignored.
        query: z.object({
          after: z.string().optional().openapi({
            description:
              "The version the agent has applied. When it is exactly the latest, the reply is 204.",
          }),
        }),
      },
      responses: {
        200: json(agentConfigSchema),
        204: { description: "Nothing published yet, or the latest version equals `after`" },
        401: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      if (!agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
      const raw = c.req.valid("query").after;
      const after = raw && /^\d{1,10}$/.test(raw) ? Number(raw) : null;
      const latest = await db.gatewayConfigVersion.findFirst({ orderBy: { version: "desc" } });
      // Only an exact match is "unchanged". An older latest (a restored database) is sent in
      // full, so the agent refuses it as a rollback and reports that.
      if (!latest || latest.version === after) return c.body(null, 204);
      // Agents of the previous release read format 1 only; newer agents use /stream.
      const parsed = JSON.parse(latest.body) as { format?: unknown };
      if (parsed.format !== 2)
        return c.json(
          { version: latest.version, body: latest.body, signature: latest.signature },
          200,
        );
      const legacy = legacyConfig(gatewayConfigSchema.parse(parsed));
      if (!legacy || !config.GATEWAY_CONFIG_SIGNING_KEY)
        return c.json({ error: "gateway_config_format_unsupported" }, 409);
      const body = canonicalJson(legacy);
      return c.json(
        {
          version: latest.version,
          body,
          signature: signConfig(body, config.GATEWAY_CONFIG_SIGNING_KEY),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/gateway-agent/report",
      request: { body: json(agentReportSchema) },
      responses: { 200: json(okSchema), 401: json(errorSchema) },
    }),
    async (c) => {
      if (!agentAllowed(c)) return c.json({ error: "unauthorized" }, 401);
      const report = c.req.valid("json");
      const data = {
        appliedVersion: report.appliedVersion,
        lastSeenAt: new Date(),
        lastError: report.error,
        // Older agents do not send it; their routes are never quarantined.
        routeErrors: report.routeErrors ?? [],
        certificateNotAfter: report.certificateNotAfter
          ? new Date(report.certificateNotAfter)
          : null,
      };
      const previous =
        report.error === null
          ? null
          : await db.gatewayAgentReport.findUnique({
              where: { agentId: report.agentId },
              select: { lastError: true },
            });
      await db.gatewayAgentReport.upsert({
        where: { agentId: report.agentId },
        create: { agentId: report.agentId, ...data },
        update: data,
      });
      // Two failing heartbeats in a row; administrators hear about an agent once a day.
      if (report.error !== null && previous?.lastError)
        await notify(db, gatewayAgentUnhealthy, {
          recipients: await adminRecipients(db),
          subject: { type: "gateway_agent", id: report.agentId },
          data: { agentId: report.agentId, error: report.error },
          dedupeKey: `system.gateway_agent_unhealthy:${report.agentId}:${data.lastSeenAt.toISOString().slice(0, 10)}`,
        });
      // Unhealthy heartbeats retain diagnostics; age alone never identifies a retired replica.
      if (report.error === null && report.appliedVersion !== null) {
        // Check age in DELETE itself so a concurrently refreshed heartbeat survives cleanup.
        await db.gatewayAgentReport.deleteMany({
          where: {
            agentId: { not: report.agentId },
            lastSeenAt: { lt: new Date(data.lastSeenAt.getTime() - AGENT_REPORT_RETENTION_MS) },
          },
        });
      }
      return c.json({ ok: true as const }, 200);
    },
  );

  registerProbeRoutes(context, { manager, agentAllowed });
}
