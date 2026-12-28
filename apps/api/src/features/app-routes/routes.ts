import { createHash, timingSafeEqual } from "node:crypto";
import { routeHost, routeSuffixes } from "./suffixes.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import type { Authenticated, RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import {
  canManageApp,
  canUseLabServices,
  manageableAppsWhere,
  requireAppAccess,
} from "../admin/app-access.ts";
import { deleteApplicationRecord } from "./sso-link.ts";
import { goneReason, TEMPORARY_LEASE_MS } from "./leases.ts";
import {
  agentConfigSchema,
  agentReportSchema,
  appRouteChangedSchema,
  appRouteInputSchema,
  appRouteLeaseSchema,
  appRoutesOverviewSchema,
  configInvalidSchema,
  customHostCheckInputSchema,
  customHostCheckSchema,
  customHostDnsSchema,
  deleteAppRouteSchema,
  networkInputSchema,
  publishedSchema,
  publishSchema,
  routeConflictSchema,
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
  parseCandidate,
  parseCidr,
  signConfig,
  type Cidr,
} from "./gateway-config.ts";
import { checkChange, compilable, ConfigInvalidError, latestVersion } from "./config-compiler.ts";
import { recordChange, settleChange } from "./config-changes.ts";
import { upstreamAddresses } from "./cluster-dns.ts";
import {
  commitRemoval,
  createRouteChanges,
  reconcileConfig,
  type Actor,
  type ChangeResult,
} from "./route-changes.ts";
import { answerChange } from "./change-response.ts";
import { machineConfirmations, machineWait, type MachineServicePolicy } from "./machine-target.ts";
import { registerRevisionRoutes } from "./revision-routes.ts";
import { registerAccessRoutes } from "./access-routes.ts";
import type { GuestService } from "../gateway-guests/service.ts";
import { registerExternalOwnerRoutes } from "../gateway-guests/owner-routes.ts";
import { isMemberEmail, previewGuest, revokeRouteGuestSessions } from "../gateway-guests/store.ts";
import { registerServiceTokenRoutes } from "./service-token-routes.ts";
import { gatewaySync } from "./sync.ts";
import { gatewayAgentUnhealthy } from "../notifications/catalog.ts";
import { agentCurrent } from "./agent-release.ts";
import { AGENT_ONLINE_MS, registerProbeRoutes } from "./probe.ts";
import { itRecipients, notify } from "../notifications/notify.ts";
import { customHostInputProblem, normalizeInput, routeInclude, routeView } from "./store.ts";
import { registerPersonalPrefixRoutes } from "./personal-prefix-routes.ts";
import { ensurePrefix } from "./personal-prefix.ts";
import {
  checkHostDns,
  labHost,
  publicDnsLookup,
  reservedHosts,
  type HostLookup,
} from "./custom-hosts.ts";

// A replaced agent pod stops reporting; its row goes once a healthy agent has reported for an hour.
const AGENT_REPORT_RETENTION_MS = 60 * 60 * 1000;
const idParam = z.object({ id: z.uuid() });
const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Apps gateway: members manage routes of their own apps and admins manage all of them,
 * `<label>.<suffix>` routes to approved public/private IPs, with an on/off switch, access mode
 * (public, any account, roles), client allowlist and Portal listing. Every saved change compiles
 * a new signed configuration in its own transaction; the gateway agents follow it at once.
 */
export function registerAppRouteRoutes(
  context: RouteContext,
  machineServices?: MachineServicePolicy,
  guests: GuestService | null = null,
  lookup: HostLookup = publicDnsLookup,
): void {
  const { app, db, config, authenticateRequest } = context;
  const suffixes = routeSuffixes(config);
  const publishable = compilable(config);
  const wanConfigured = Boolean(config.GATEWAY_WAN_ENABLED && config.GATEWAY_WAN_ADDRESS);
  const changes = createRouteChanges(db, config, machineServices, lookup);
  registerPersonalPrefixRoutes(context, changes);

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

  /** Who saved a change: the CLI (bearer token), a script (API token) or the web. */
  const actorOf = (auth: {
    user: { id: string; username?: string | null };
    via: Authenticated["via"];
    roles: readonly string[];
  }): Actor & { id: string } => ({
    id: auth.user.id,
    source: auth.via === "bearer" ? "CLI" : auth.via === "api_token" ? "API" : "WEB",
    admin: hasAdminRole(auth),
    username: auth.user.username ?? null,
  });

  const changeResponse = (c: Context, result: ChangeResult) => answerChange(c, result, suffixes);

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
      const [roles, networks, routes, reports] = await Promise.all([
        db.role.findMany({ orderBy: { key: "asc" }, select: { key: true, label: true } }),
        db.upstreamNetwork.findMany({ orderBy: { cidr: "asc" } }),
        db.appRoute.findMany({
          where: { application: manageableAppsWhere(auth) },
          orderBy: { hostnameLabel: "asc" },
          include: routeInclude,
        }),
        db.gatewayAgentReport.findMany({ orderBy: { agentId: "asc" } }),
      ]);
      const now = Date.now();
      const ids = [...new Set(routes.flatMap((route) => route.memberIds ?? []))];
      const [reaches, confirmed, accessPeople] = await Promise.all([
        upstreamAddresses(routes.map((route) => route.upstreamHost)),
        machineConfirmations(
          db,
          routes.flatMap((route) => (route.machineId ? [route.machineId] : [])),
        ),
        !ids.length
          ? []
          : db.user.findMany({
              where: { id: { in: ids } },
              select: { id: true, displayName: true, username: true },
            }),
      ]);
      return c.json(
        {
          configured: publishable,
          wanAddress: config.GATEWAY_WAN_ADDRESS ?? null,
          wanConfigured,
          allowAnyUpstream: config.GATEWAY_ALLOW_ANY_UPSTREAM,
          suffix: suffixes?.wan ?? null,
          internalSuffix: suffixes?.internal ?? null,
          infraSuffix: suffixes?.infra ?? null,
          // The member's personal address prefix (個人網址): their MEMBER addresses sit under it.
          namespace: await ensurePrefix(db, auth.user.id),
          zonesAllowed: hasAdminRole(auth),
          labDomains: config.APP_ROUTE_LAB_DOMAINS,
          labDomainsAllowed: hasAdminRole(auth),
          roles,
          accessPeople,
          networks: networks.map((network) => ({
            id: network.id,
            cidr: network.cidr,
            label: network.label,
            routes: routes.filter((route) => {
              const parsed = parseCidr(network.cidr);
              return parsed
                ? reaches(route.upstreamHost).some((address) => cidrHas(parsed, address))
                : false;
            }).length,
          })),
          routes: routes.map((route) => routeView(route, suffixes, machineWait(route, confirmed))),
          gateways: reports.map((report) => ({
            agentId: report.agentId,
            appliedVersion: report.appliedVersion,
            lastSeenAt: report.lastSeenAt.toISOString(),
            lastError: report.lastError,
            certificateNotAfter: report.certificateNotAfter?.toISOString() ?? null,
            online: now - report.lastSeenAt.getTime() < AGENT_ONLINE_MS,
            agentVersion: report.agentVersion,
            outdated: !agentCurrent(report),
          })),
          sync: await gatewaySync(
            db,
            routes.map((route) => route.id),
            now,
          ),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes",
      description:
        "Creates the route and its Portal entry; it takes effect at once (the answer comes after the gateway configuration that contains it is signed, see `receipt`). New routes default to the WAN ingress; while WAN is not set up at a gateway, that gateway reports the route as `wan_disabled` instead of refusing anything else. A route to a HsuLab Connect machine service is saved before the machine confirms that the service is public (or before Portal knows the machine): it answers `status: waiting_machine` and goes live by itself when Connect reports the machine's signed policy. Only the machine's owner and administrators may attach (`machine_owner_required`). Whoever creates the route owns its app and, unless an administrator picks LAB or INFRA, it lives under their username (MEMBER), administrators included; an administrator may change the zone and owner later.",
      request: { body: json(appRouteInputSchema) },
      responses: {
        200: json(appRouteChangedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        422: json(z.union([configInvalidSchema, customHostDnsSchema])),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      if (!suffixes) return c.json({ error: "gateway_not_configured" }, 400);
      const raw = c.req.valid("json");
      const input = normalizeInput(raw);
      if (!input) return c.json({ error: "access_required" }, 400);
      return changeResponse(
        c,
        await changes.create(actorOf(result.auth), {
          ...input,
          lease: raw.lease,
          leaseDevice: raw.leaseDevice,
        }),
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/custom-host-check",
      description:
        "Checks a custom domain before saving it (重新檢查): the same rules a save applies (format, reserved hosts, lab domains for administrators only, not taken by another route), then whether public DNS resolves it to exactly `wanAddress`. Changes nothing.",
      request: { body: json(customHostCheckInputSchema) },
      responses: {
        200: json(customHostCheckSchema),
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
      const expected = config.GATEWAY_WAN_ADDRESS;
      if (!expected) return c.json({ error: "custom_host_unavailable" }, 400);
      const { host, routeId } = c.req.valid("json");
      const current = routeId ? await manageableRoute(db, result.auth, routeId) : null;
      if (routeId && !current) return c.json({ error: "not_found" }, 404);
      if (
        (labHost(host, config.APP_ROUTE_LAB_DOMAINS) ||
          labHost(current?.customHost, config.APP_ROUTE_LAB_DOMAINS)) &&
        !hasAdminRole(result.auth)
      )
        return c.json({ error: "custom_host_admin_only" }, 403);
      // The host's own rules; a route without WAN learns that when it saves.
      const problem = customHostInputProblem(host, "WAN", {
        suffixes,
        portalHost: new URL(config.PUBLIC_ORIGIN).hostname,
        reservedHosts: reservedHosts(config),
      });
      if (problem) return c.json({ error: problem }, 400);
      const taken = await db.appRoute.findFirst({
        where: { customHost: host, ...(routeId ? { id: { not: routeId } } : {}) },
        select: { id: true },
      });
      if (taken) return c.json({ error: "hostname_exists" }, 409);
      const check = await checkHostDns(host, expected, lookup);
      return c.json(
        check.ok ? { ...check, reason: null, proxied: false } : { ...check, ok: false },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/app-routes/{id}",
      description:
        "Changes the fields sent; the change takes effect at once. With an older `expectedRevision` the save still goes through when nobody changed the same fields since (fields sent unchanged are ignored); otherwise 409 names the fields and who changed them. 422 when the gateway configuration would become invalid, or (`custom_host_dns`) when a new custom domain does not resolve to `wanAddress` yet; nothing is saved then.",
      request: { params: idParam, body: json(updateAppRouteSchema) },
      responses: {
        200: json(appRouteChangedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(z.union([routeConflictSchema, errorSchema])),
        422: json(z.union([configInvalidSchema, customHostDnsSchema])),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      if (!suffixes) return c.json({ error: "gateway_not_configured" }, 400);
      const { id } = c.req.valid("param");
      const { expectedRevision, access, accessPolicy, ...patch } = c.req.valid("json");
      const existing = await manageableRoute(db, result.auth, id);
      if (!existing) return c.json({ error: "not_found" }, 404);
      return changeResponse(
        c,
        await changes.patch(actorOf(result.auth), id, expectedRevision, {
          ...patch,
          access: accessPolicy,
          legacyAccess: access,
        }),
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/{id}/delete",
      description:
        "Deletes the route and its entry. A linked sign-in app stays (unlinked) unless deleteSso is set; deleting it needs the right to manage that app too. Like every change it takes effect at once.",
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
      const removal = await commitRemoval(db, config, result.auth.user.id, async (tx) => {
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
        // The owner is kept so a later heartbeat from the owner learns why it is gone.
        await audit(tx, result.auth.user.id, "app_route.delete", id, {
          hostname: route.hostnameLabel,
          ownerId: route.application.ownerId,
          ownerRoleKey: route.application.ownerRole?.key ?? null,
          revision: route.revision,
          source: actorOf(result.auth).source,
          ...(route.ssoApplicationId
            ? { ssoApplicationId: route.ssoApplicationId, ssoDeleted: Boolean(sso) }
            : {}),
          ...(route.leaseKind ? { lease: route.leaseKind } : {}),
        });
        return { outcome: "removed", revision: route.revision } as const;
      });
      const outcome = removal.result;
      if (outcome.outcome === "removed")
        return c.json(
          {
            ok: true as const,
            gatewayVersion: removal.configVersion,
            removalPending: removal.removalPending,
            receipt: {
              revision: outcome.revision,
              configVersion: removal.configVersion,
              generation: removal.generation,
            },
          },
          200,
        );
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
          roles: result.auth.roles,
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
        422: json(errorSchema),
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
          // Gateway-wide rules first; the compile after the commit applies it.
          await checkChange(tx, config, []);
          return { row, change: await recordChange(tx) };
        });
        await settleChange(db, config, created.change, { actorId: result.auth.user.id });
        return c.json(
          { id: created.row.id, cidr: created.row.cidr, label: created.row.label, routes: 0 },
          200,
        );
      } catch (error) {
        if (error instanceof ConfigInvalidError)
          return c.json({ error: "gateway_config_invalid" }, 422);
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "network_exists" }, 409);
        throw error;
      }
    },
  );

  /**
   * What removing a network changes. Routes whose address no other approved network covers are
   * kept but no longer served (their sync status says 目的地不在可轉送網段) until a network covers
   * them again or their address changes; machine routes whose direct address it covered keep
   * working through the relay.
   */
  async function networkImpact(tx: Prisma.TransactionClient | typeof db, removed: { id: string }) {
    const [networks, routes] = await Promise.all([
      tx.upstreamNetwork.findMany({ select: { id: true, cidr: true } }),
      tx.appRoute.findMany({
        where: { OR: [{ upstreamHost: { not: null } }, { machineDirectCandidate: { not: null } }] },
        orderBy: { hostnameLabel: "asc" },
        select: {
          id: true,
          hostnameLabel: true,
          zone: true,
          namespace: true,
          customHost: true,
          ingress: true,
          upstreamHost: true,
          machineDirectCandidate: true,
        },
      }),
    ]);
    const network = networks.find((item) => item.id === removed.id);
    const parsed = network ? parseCidr(network.cidr) : null;
    if (!parsed || config.GATEWAY_ALLOW_ANY_UPSTREAM) return { unserved: [], relayed: [] };
    const rest = networks
      .filter((item) => item.id !== removed.id)
      .map((item) => parseCidr(item.cidr))
      .filter((item): item is Cidr => item !== null);
    const reaches = await upstreamAddresses(routes.map((route) => route.upstreamHost));
    const losesAddress = (address: string) =>
      cidrHas(parsed, address) && !rest.some((item) => cidrHas(item, address));
    const loses = (host: string | null | undefined) => reaches(host).some(losesAddress);
    const view = (route: (typeof routes)[number]) => ({
      id: route.id,
      hostname: suffixes ? routeHost(suffixes, route) : route.hostnameLabel,
    });
    return {
      unserved: routes.filter((route) => loses(route.upstreamHost)).map(view),
      relayed: routes
        .filter(
          (route) =>
            route.machineDirectCandidate &&
            losesAddress(parseCandidate(route.machineDirectCandidate)?.host ?? ""),
        )
        .map(view),
    };
  }

  const affectedRouteSchema = z.object({ id: z.uuid(), hostname: z.string() });
  const networkDeletionSchema = z
    .object({
      network: upstreamNetworkSchema,
      /** Routes kept but no longer served: no other approved network covers their address. */
      unserved: z.array(affectedRouteSchema),
      /** Machine routes that lose their direct path and keep working through the relay. */
      relayed: z.array(affectedRouteSchema),
    })
    .openapi("UpstreamNetworkDeletion");

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/app-routes/networks/{id}/deletion",
      description: "What removing this approved network changes. Nothing changes.",
      request: { params: idParam },
      responses: {
        200: json(networkDeletionSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const network = await db.upstreamNetwork.findUnique({
        where: { id: c.req.valid("param").id },
      });
      if (!network) return c.json({ error: "not_found" }, 404);
      const impact = await networkImpact(db, network);
      return c.json(
        {
          network: {
            id: network.id,
            cidr: network.cidr,
            label: network.label,
            routes: impact.unserved.length,
          },
          ...impact,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/networks/{id}/delete",
      description:
        "Removes an approved network, never refused while routes use it: routes no other network covers stay saved but are left out of the gateway configuration (sync status network_not_approved), as GET …/deletion lists.",
      request: { params: idParam },
      responses: {
        200: json(
          z
            .object({ ok: z.literal(true), unserved: z.array(affectedRouteSchema) })
            .openapi("UpstreamNetworkRemoved"),
        ),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        422: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const outcome = await db
        .$transaction(
          async (tx) => {
            const network = await tx.upstreamNetwork.findUnique({ where: { id } });
            if (!network) return null;
            const { unserved } = await networkImpact(tx, network);
            await tx.upstreamNetwork.delete({ where: { id } });
            await tx.auditEvent.create({
              data: {
                actorId: result.auth.user.id,
                action: "app_route.network.remove",
                targetType: "upstream_network",
                targetId: id,
                outcome: "success",
                detail: { cidr: network.cidr, unserved: unserved.map((route) => route.id) },
              },
            });
            // Routes that no longer pass are left out by the compile, not refused (settle()).
            return { unserved, change: await recordChange(tx) };
          },
          { timeout: 15_000 },
        )
        .then(async (removed) => {
          if (removed)
            await settleChange(db, config, removed.change, { actorId: result.auth.user.id });
          return removed;
        })
        .catch((error: unknown) => {
          if (error instanceof ConfigInvalidError) return "config_invalid" as const;
          throw error;
        });
      if (outcome === "config_invalid") return c.json({ error: "gateway_config_invalid" }, 422);
      if (!outcome) return c.json({ error: "not_found" }, 404);
      return c.json({ ok: true as const, unserved: outcome.unserved }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/app-routes/publish",
      deprecated: true,
      description:
        "Deprecated no-op, kept so older CLIs keep working: every route change takes effect when it is saved. Answers with the current configuration version (compiling first when a deployment setting changed).",
      request: { body: json(publishSchema) },
      responses: {
        200: json(publishedSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await manager(c);
      if ("response" in result) return result.response;
      if (!publishable) return c.json({ error: "gateway_not_configured" }, 400);
      const compiled = await reconcileConfig(db, config);
      const version = compiled?.version ?? (await latestVersion(db));
      const latest =
        version === null
          ? null
          : await db.gatewayConfigVersion.findUnique({
              where: { version },
              select: { body: true },
            });
      const routes = latest ? (JSON.parse(latest.body) as { routes?: unknown[] }).routes : [];
      return c.json({ version: version ?? 0, routes: routes?.length ?? 0 }, 200);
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
        // Agents before v0.1.85 send neither; what an earlier stream request said is kept.
        ...(report.agentVersion !== undefined && { agentVersion: report.agentVersion }),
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
          recipients: await itRecipients(db),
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
  registerRevisionRoutes(context, { manager, manageableRoute, changes, actorOf });
  registerServiceTokenRoutes(context, { manager, manageableRoute });
  registerAccessRoutes(context, {
    manager,
    manageableRoute,
    guestPreview: async (tx, route, email) =>
      (await isMemberEmail(tx, email))
        ? { admitted: false, reason: "member_email" }
        : previewGuest(
            tx,
            {
              id: route.id,
              externalPolicy: await tx.externalAccessPolicy.findUnique({
                where: { routeId: route.id },
                include: { patterns: true },
              }),
            },
            email,
          ),
    revokeGuestSessions: (routeId) => revokeRouteGuestSessions(db, routeId),
  });
  if (guests) registerExternalOwnerRoutes(context, { manager, manageableRoute, guests });
}
