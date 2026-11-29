import { z } from "@hono/zod-openapi";
import { DEFAULT_CATEGORY } from "../admin/app-categories.ts";
import { PROBE_PATH, TCP_CODES, TLS_CODES, WEBSOCKET_CODES } from "./probe-check.ts";

const roleKeys = z.array(z.string().min(1).max(64)).max(32);
/** The 我的應用 category the route's app is listed under. */
const category = z.string().trim().min(1).max(80);

export const upstreamSchema = z
  .object({
    scheme: z.enum(["http", "https"]),
    host: z.string().trim().min(2).max(45),
    port: z.number().int().min(1).max(65535),
    /** HTTPS upstream with a self-signed certificate. */
    insecure: z.boolean(),
  })
  .strict()
  .openapi("AppRouteUpstream");

export const appRouteRuleSchema = z
  .object({
    /** Starts with "/", no trailing "/"; covers the path itself and everything below it. */
    prefix: z.string().trim().min(2).max(200),
    /** Empty means every method. */
    methods: z.array(z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])).max(7),
    mode: z.enum(["PUBLIC", "SSO", "SSO_OR_TOKEN", "TOKEN"]),
  })
  .strict()
  .openapi("AppRouteRule");

export const appRouteInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    hostnameLabel: z.string().trim().toLowerCase().min(1).max(63),
    ingress: z.enum(["INTERNAL", "WAN"]).default("INTERNAL"),
    upstream: upstreamSchema,
    enabled: z.boolean(),
    access: z.enum(["PUBLIC", "SSO", "SSO_ROLES"]),
    /** Who may open it, when access is SSO_ROLES. */
    accessRoles: roleKeys,
    /** Client networks allowed to connect; empty means anywhere. */
    sourceAllowlist: z.array(z.string().trim().max(49)).max(64),
    /** Shown in the Portal app list, to the directory roles below. */
    listed: z.boolean(),
    directoryRoles: roleKeys,
    category: category.default(DEFAULT_CATEGORY),
    /** Paths with their own access mode; the longest matching prefix wins. */
    rules: z.array(appRouteRuleSchema).max(50).optional(),
    /** Where access tokens are read: null for `Authorization: Bearer`. */
    tokenHeader: z.string().trim().max(64).nullable().optional(),
    /**
     * Kept alive by the computer that exposes it (`hsulab expose`): `temporary` routes are
     * deleted about two minutes after the last heartbeat; `service` routes stay and only show
     * when they were last seen. Omitted for routes managed by hand.
     */
    lease: z.enum(["temporary", "service"]).optional(),
    /** The computer holding the lease, e.g. its host name. */
    leaseDevice: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .openapi("AppRouteInput");

export const updateAppRouteSchema = appRouteInputSchema
  .omit({ lease: true, leaseDevice: true })
  .partial()
  .extend({
    expectedRevision: z.number().int().positive(),
    ingress: z.enum(["INTERNAL", "WAN"]).optional(),
    category: category.optional(),
  })
  .strict()
  .openapi("UpdateAppRoute");

export const appRouteLeaseSchema = z
  .object({
    kind: z.enum(["TEMPORARY", "SERVICE"]),
    /** TEMPORARY: deleted after this unless a heartbeat arrives first; null for SERVICE. */
    expiresAt: z.iso.datetime().nullable(),
    lastSeenAt: z.iso.datetime().nullable(),
    device: z.string().nullable(),
  })
  .openapi("AppRouteLease");

export const routeGoneSchema = z
  .object({
    error: z.literal("route_deleted"),
    /** `deleted`: someone deleted it (web or CLI); `lease_expired`: heartbeats stopped. */
    reason: z.enum(["deleted", "lease_expired"]),
  })
  .openapi("AppRouteGone");

export const appRouteSchema = z
  .object({
    id: z.uuid(),
    revision: z.number().int().positive(),
    applicationId: z.uuid(),
    name: z.string(),
    hostnameLabel: z.string(),
    hostname: z.string(),
    ingress: z.enum(["INTERNAL", "WAN"]),
    upstream: upstreamSchema,
    enabled: z.boolean(),
    access: z.enum(["PUBLIC", "SSO", "SSO_ROLES"]),
    accessRoles: z.array(z.string()),
    sourceAllowlist: z.array(z.string()),
    listed: z.boolean(),
    directoryRoles: z.array(z.string()),
    category: z.string(),
    rules: z.array(appRouteRuleSchema.extend({ id: z.uuid() })),
    tokenHeader: z.string().nullable(),
    lease: appRouteLeaseSchema.nullable(),
    updatedAt: z.iso.datetime(),
  })
  .openapi("AppRoute");

export const upstreamNetworkSchema = z
  .object({
    id: z.uuid(),
    cidr: z.string(),
    label: z.string(),
    routes: z.number().int(),
  })
  .openapi("UpstreamNetwork");

export const networkInputSchema = z
  .object({ cidr: z.string().trim().min(3).max(49), label: z.string().trim().min(1).max(80) })
  .strict()
  .openapi("UpstreamNetworkInput");

export const gatewayChangeSchema = z
  .object({
    routeId: z.uuid(),
    hostname: z.string(),
    kind: z.enum(["added", "removed", "changed"]),
    fields: z.array(z.string()),
    /** Published and next value per changed field, as short display text. */
    details: z.array(
      z.object({ field: z.string(), from: z.string().nullable(), to: z.string().nullable() }),
    ),
  })
  .openapi("GatewayChange");

export const gatewayAgentSchema = z
  .object({
    agentId: z.string(),
    appliedVersion: z.number().int().nullable(),
    lastSeenAt: z.iso.datetime(),
    lastError: z.string().nullable(),
    certificateNotAfter: z.iso.datetime().nullable(),
    /** Reported within the last two minutes. */
    online: z.boolean(),
  })
  .openapi("GatewayAgent");

export const appRoutesOverviewSchema = z
  .object({
    /** Publishing needs the suffix, signing key and agent token. */
    configured: z.boolean(),
    wanAddress: z.ipv4().nullable(),
    wanConfigured: z.boolean(),
    allowAnyUpstream: z.boolean(),
    /** Admins only; members see it through othersPending. */
    upstreamPolicyChanged: z.boolean(),
    suffix: z.string().nullable(),
    /** Suffix for INTERNAL routes; equals `suffix` when no separate one is configured. */
    internalSuffix: z.string().nullable(),
    roles: z.array(z.object({ key: z.string(), label: z.string() })),
    networks: z.array(upstreamNetworkSchema),
    routes: z.array(appRouteSchema),
    published: z.object({ version: z.number().int(), publishedAt: z.iso.datetime() }).nullable(),
    /** What publishing now would change at the gateway (members: only their own routes). */
    changes: z.array(gatewayChangeSchema),
    /**
     * Publishing would also apply changes this person cannot publish (other people's routes or
     * gateway-wide settings); an administrator must publish them first. Always false for admins.
     */
    othersPending: z.boolean(),
    gateways: z.array(gatewayAgentSchema),
  })
  .openapi("AppRoutesOverview");

export const publishSchema = z
  .object({ expectedVersion: z.number().int().positive().nullable() })
  .strict()
  .openapi("PublishGatewayConfig");

export const publishedSchema = z
  .object({ version: z.number().int(), routes: z.number().int() })
  .openapi("PublishedGatewayConfig");

export const agentConfigSchema = z
  .object({ version: z.number().int(), body: z.string(), signature: z.string() })
  .openapi("GatewayAgentConfig");

export const agentReportSchema = z
  .object({
    agentId: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/),
    appliedVersion: z.number().int().positive().nullable(),
    error: z.string().max(500).nullable(),
    certificateNotAfter: z.iso.datetime().nullable(),
    /** Routes of the applied configuration this agent does not serve, and why. */
    routeErrors: z
      .array(
        z
          .object({
            routeId: z.uuid(),
            code: z.string().regex(/^[a-z_]{1,40}$/),
          })
          .strict(),
      )
      .max(500)
      .optional(),
  })
  .strict()
  .openapi("GatewayAgentReport");

/** Attach an existing OIDC/SAML app to a route; the pair is listed as one entry. */
export const routeSsoLinkSchema = z
  .object({ applicationId: z.uuid() })
  .strict()
  .openapi("RouteSsoLink");

/** A deletion takes effect at once: its removal alone is published to the gateway. */
export const routeDeletedSchema = z
  .object({
    ok: z.literal(true),
    /** The gateway configuration that removed it; null when it was never published. */
    gatewayVersion: z.number().int().nullable(),
    /** The gateway still serves it (publishing failed); retried within 30 s. */
    removalPending: z.boolean(),
  })
  .openapi("RouteDeleted");

export const deleteAppRouteSchema = z
  .object({
    /** Also delete the linked sign-in app and its credentials. By default it stays, unlinked. */
    deleteSso: z.boolean().default(false),
  })
  .strict()
  .openapi("DeleteAppRoute");

/** A reachability check of an upstream, run by every online gateway agent. */
export const probeInputSchema = z
  .object({
    /** An IP literal, validated exactly like a route upstream. */
    host: z.string().trim().min(2).max(45),
    port: z.number().int().min(1).max(65535),
    scheme: z.enum(["http", "https"]),
    /** HTTPS upstream with a self-signed certificate. */
    insecure: z.boolean().optional(),
    path: z.string().max(256).regex(PROBE_PATH).default("/"),
    /** Also try an HTTP/1.1 WebSocket upgrade. */
    websocket: z.boolean().optional(),
  })
  .strict()
  .openapi("GatewayProbeInput");

export const probeAcceptedSchema = z.object({ id: z.uuid() }).openapi("GatewayProbeAccepted");

export const probeRateLimitedSchema = z
  .object({ error: z.literal("rate_limited"), retryAfter: z.number().int().positive() })
  .openapi("GatewayProbeRateLimited");

export const probeSchema = z
  .object({
    id: z.uuid(),
    /** `done` once every online gateway answered or the probe's 30 s deadline passed. */
    status: z.enum(["pending", "done", "expired"]),
    target: z.object({
      scheme: z.enum(["http", "https"]),
      host: z.string(),
      port: z.number().int(),
      insecure: z.boolean(),
      path: z.string(),
      websocket: z.boolean(),
    }),
    /** Fixed codes only; empty once expired (10 minutes). */
    results: z.array(
      z.object({
        gatewayId: z.string(),
        gatewayName: z.string(),
        tcp: z.enum(TCP_CODES),
        http: z.object({ status: z.number().int() }).nullable(),
        tls: z.enum(TLS_CODES).nullable(),
        websocket: z.enum(WEBSOCKET_CODES).nullable(),
        latencyMs: z.number().int().nullable(),
      }),
    ),
  })
  .openapi("GatewayProbe");
