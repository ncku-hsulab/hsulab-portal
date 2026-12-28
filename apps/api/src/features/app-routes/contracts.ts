import { z } from "@hono/zod-openapi";
import { DEFAULT_CATEGORY } from "../admin/app-categories.ts";
import { MACHINE_SERVICE } from "./gateway-config.ts";
import { PROBE_PATH, TCP_CODES, TLS_CODES, WEBSOCKET_CODES } from "./probe-check.ts";

const roleKeys = z.array(z.string().min(1).max(64)).max(32);
/** The 我的應用 category the route's app is listed under. */
const category = z.string().trim().min(1).max(80);

/** Route name zones (suffixes.ts). */
export const ROUTE_ZONES = ["LAB", "INFRA", "MEMBER"] as const;
export const upstreamSchema = z
  .object({
    scheme: z.enum(["http", "https"]),
    /**
     * An IP, or an in-cluster Service name (`<service>.<namespace>.svc`, stored as
     * `….svc.cluster.local`). A name must resolve to Service addresses only; one that does not
     * resolve is saved and served once it does.
     */
    host: z.string().trim().min(2).max(253),
    port: z.number().int().min(1).max(65535),
    /** HTTPS upstream with a self-signed certificate. */
    insecure: z.boolean(),
  })
  .strict()
  .openapi("AppRouteUpstream");

/**
 * A service on a HsuLab Connect machine as the route's target. `AUTO`: directly when the
 * gateway reaches the machine, otherwise through the relay; `DIRECT`: directly only (the relay
 * only when there is no usable direct address); `TUNNEL`: always through the relay. Only
 * services whose signed machine policy allows public routes can be attached.
 */
export const machineTargetSchema = z
  .object({
    machineId: z.uuid(),
    service: z.string().trim().regex(MACHINE_SERVICE),
    mode: z.enum(["AUTO", "DIRECT", "TUNNEL"]),
  })
  .strict()
  .openapi("AppRouteMachineTarget");

/** A route's machine target as stored, with the direct address Connect last reported. */
export const appRouteMachineSchema = machineTargetSchema
  .extend({
    /** Where Connect last said the gateway can reach the service directly; null: relay only. */
    directCandidate: z.string().nullable(),
  })
  .openapi("AppRouteMachine");

export const appRouteRuleSchema = z
  .object({
    /** Starts with "/", no trailing "/"; covers the path itself and everything below it. */
    prefix: z.string().trim().min(2).max(200),
    /** Empty means every method. */
    methods: z.array(z.enum(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"])).max(7),
    /** What the path needs: PUBLIC, sign-in (SSO), sign-in or an access token, or a token. */
    mode: z.enum(["PUBLIC", "SSO", "SSO_OR_TOKEN", "TOKEN"]),
    /** Whose sign-in counts on this path: anyone who may sign in, members only, externals only. */
    audience: z.enum(["ANY", "MEMBERS", "EXTERNALS"]).default("ANY"),
  })
  .strict()
  .openapi("AppRouteRule");

/**
 * Who may open a route. `mode`: PUBLIC (免登入: anyone; an enabled audience may still sign in
 * and then arrives with identity) or SIGN_IN. `members`: HsuLab accounts, all of them or only
 * the route's roles (`accessRoles`). `externals`: people outside the lab, by email.
 */
export const accessPolicySchema = z
  .object({
    mode: z.enum(["PUBLIC", "SIGN_IN"]),
    members: z
      .object({
        enabled: z.boolean(),
        rolesOnly: z.boolean(),
        userIds: z.array(z.uuid()).min(1).max(200).optional(),
      })
      .strict(),
    externals: z.object({ enabled: z.boolean() }).strict(),
  })
  .strict()
  .openapi("AppRouteAccessPolicy");
/** The single value older clients send and read: PUBLIC, any account (SSO), or roles. */
export const legacyAccessSchema = z.enum(["PUBLIC", "SSO", "SSO_ROLES"]);

/** RouteSnapshot v2: a route as its editor sees it, at one revision (see route-snapshot.ts). */
export const routeSnapshotSchema = z
  .object({
    v: z.literal(2),
    name: z.string(),
    hostnameLabel: z.string(),
    ingress: z.enum(["INTERNAL", "WAN"]),
    /** Added with custom hosts; older revisions read as null. */
    customHost: z.string().nullable().default(null),
    /** Added with zones (2026-12-08); older revisions read as LAB. */
    zone: z.enum(ROUTE_ZONES).default("LAB"),
    /** MEMBER: the owner's username when the route entered the zone; empty otherwise. */
    namespace: z.string().default(""),
    /** Null when the route points at a machine. */
    upstream: upstreamSchema.nullable(),
    /** Added with machine routes; older revisions read as null. */
    machine: z.union([machineTargetSchema, z.null()]).default(null),
    enabled: z.boolean(),
    access: accessPolicySchema,
    accessRoles: z.array(z.string()),
    sourceAllowlist: z.array(z.string()),
    listed: z.boolean(),
    directoryRoles: z.array(z.string()),
    category: z.string(),
    rules: z.array(appRouteRuleSchema),
    tokenHeader: z.string().nullable(),
  })
  .openapi("AppRouteSnapshot");

/** A host name as typed: trimmed, lowercase, without a trailing dot. */
const customHostSchema = z
  .string()
  .trim()
  .toLowerCase()
  .overwrite((host) => host.replace(/\.$/, ""))
  .min(1)
  .max(253);

export const appRouteInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    hostnameLabel: z.string().trim().toLowerCase().min(1).max(63),
    /** New routes are public (WAN) unless asked otherwise; existing routes keep theirs. */
    ingress: z.enum(["INTERNAL", "WAN"]).default("WAN"),
    /**
     * Where the name lives: MEMBER `<label>.<username>.<suffix>` (a person's own service, the
     * default for everyone, administrators included), LAB `<label>.<suffix>` (official lab apps)
     * or INFRA `<label>.<infraSuffix>` (infrastructure: always WAN and signed in). Only administrators choose LAB or INFRA (403
     * `zone_admin_only`); so does changing a LAB or INFRA route's name, ingress or custom domain
     * for anyone else. A route moved into INFRA (or created there) needs an owner who is an
     * administrator, a person with the `admin` role or that role (409 `infra_owner_admin_only`).
     * A MEMBER route lives under its app owner's username, fixed when it enters the zone.
     */
    zone: z.enum(ROUTE_ZONES).optional(),
    /**
     * A custom domain: serve the route at this exact host instead of `<label>.<suffix>`; null
     * for none. Any domain outside the route suffixes and the platform's own hosts; the route
     * must use the WAN ingress. Before it goes live its DNS must resolve to exactly `wanAddress`
     * (one A record, no AAAA, not proxied): otherwise 422 `custom_host_dns`. A name under the
     * lab's domains (`labDomains`) only administrators set or change (403).
     */
    customHost: customHostSchema.nullable().optional(),
    /** The IP upstream; null when `machine` is set (exactly one of the two). */
    upstream: upstreamSchema.nullable(),
    /** A HsuLab Connect machine service instead of an IP upstream. */
    machine: z.union([machineTargetSchema, z.null()]).optional(),
    enabled: z.boolean(),
    /** Who may open it. Older clients send `access` instead; one of the two is required. */
    accessPolicy: accessPolicySchema.optional(),
    /** Older clients: PUBLIC, SSO (any account) or SSO_ROLES; maps onto `accessPolicy`. */
    access: legacyAccessSchema.optional(),
    /** The member roles, when `accessPolicy.members.rolesOnly` (or access is SSO_ROLES). */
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
    /** Where it is served: `customHost` when set, otherwise `<hostnameLabel>.<suffix>`. */
    hostname: z.string(),
    customHost: z.string().nullable(),
    ingress: z.enum(["INTERNAL", "WAN"]),
    zone: z.enum(ROUTE_ZONES),
    /** MEMBER: the username the name lives under; empty otherwise. */
    namespace: z.string(),
    /** Null when the route points at a machine. */
    upstream: upstreamSchema.nullable(),
    machine: z.union([appRouteMachineSchema, z.null()]),
    enabled: z.boolean(),
    accessPolicy: accessPolicySchema,
    /** Derived for older clients; members-off routes read as SSO_ROLES with no role. */
    access: legacyAccessSchema,
    accessRoles: z.array(z.string()),
    sourceAllowlist: z.array(z.string()),
    listed: z.boolean(),
    directoryRoles: z.array(z.string()),
    category: z.string(),
    rules: z.array(appRouteRuleSchema.extend({ id: z.uuid() })),
    tokenHeader: z.string().nullable(),
    lease: appRouteLeaseSchema.nullable(),
    /**
     * `waiting_machine`: saved, but no gateway serves it until its HsuLab Connect machine
     * confirms it (no traffic); it goes live by itself. `live`: nothing on Portal's side holds
     * it back (whether every gateway loaded it is the sync status).
     */
    status: z.enum(["live", "waiting_machine"]),
    /**
     * Why it waits: `service_not_public` (the machine's signed policy does not allow public
     * routes for the service, or Portal has not heard from the machine yet) or
     * `machine_owner_required` (attached before Portal knew the machine; Connect named someone
     * else its owner). Null when live.
     */
    statusReason: z.enum(["service_not_public", "machine_owner_required"]).nullable(),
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

export const gatewayAgentSchema = z
  .object({
    agentId: z.string(),
    appliedVersion: z.number().int().nullable(),
    lastSeenAt: z.iso.datetime(),
    lastError: z.string().nullable(),
    certificateNotAfter: z.iso.datetime().nullable(),
    /** Reported within the last two minutes. */
    online: z.boolean(),
    /** The Portal release the agent runs; null from agents that do not say. */
    agentVersion: z.string().nullable(),
    /** It cannot read the access-state format this Portal sends: update its image. */
    outdated: z.boolean(),
  })
  .openapi("GatewayAgent");

/**
 * What a saved change needs at the gateways to be in effect: agents that applied this
 * configuration version and hold this access generation serve it.
 */
export const changeReceiptSchema = z
  .object({
    /** The route revision the change created (the current one when nothing changed). */
    revision: z.number().int().positive(),
    /**
     * The configuration version that contains the change. Null while the gateway is not
     * configured, or (rarely) while the change is still waiting for its compile: then the
     * newest version in the sync status takes over.
     */
    configVersion: z.number().int().positive().nullable(),
    generation: z.number().int().nonnegative(),
    /** The change's sequence (null when nothing changed); compiles include changes in bursts. */
    change: z.number().int().positive().nullable().optional(),
  })
  .openapi("RouteChangeReceipt");

export const appRouteChangedSchema = appRouteSchema
  .extend({ receipt: changeReceiptSchema })
  .openapi("AppRouteChanged");

export const routeConflictSchema = z
  .object({
    error: z.literal("route_revision_conflict"),
    /** Fields someone else changed since `expectedRevision` that this save changes too. */
    conflictingFields: z.array(z.string()),
    /** Who saved the newest of those changes; null for leases, the system or a deleted account. */
    by: z.object({ name: z.string() }).nullable(),
    at: z.iso.datetime().nullable(),
  })
  .openapi("AppRouteConflict");

/** Where a custom domain points now, against where it must point (`wanAddress`). */
const customHostDnsFields = {
  host: z.string(),
  /** The public address the name must resolve to. */
  expected: z.ipv4(),
  /** The A and AAAA addresses it resolves to now; empty when it has none. */
  found: z.array(z.string()),
  /** `missing`: no record yet; `mismatch`: points elsewhere; `unreachable`: DNS did not answer. */
  reason: z.enum(["missing", "mismatch", "unreachable"]),
  /** Some address is Cloudflare's: the record is proxied and must be DNS only. */
  proxied: z.boolean(),
};

export const customHostDnsSchema = z
  .object({ error: z.literal("custom_host_dns"), ...customHostDnsFields })
  .openapi("CustomHostDnsProblem");

export const customHostCheckInputSchema = z
  .object({
    host: customHostSchema,
    /** The route the domain is for, when it has one (its own host is not "taken"). */
    routeId: z.uuid().optional(),
  })
  .openapi("CustomHostCheckInput");

export const customHostCheckSchema = z
  .object({
    ok: z.boolean(),
    host: z.string(),
    expected: z.ipv4(),
    found: z.array(z.string()),
    /** Null when the name points at `expected`. */
    reason: z.enum(["missing", "mismatch", "unreachable"]).nullable(),
    proxied: z.boolean(),
  })
  .openapi("CustomHostCheck");

export const configInvalidSchema = z
  .object({
    error: z.literal("gateway_config_invalid"),
    /** A fixed problem code, e.g. `network_not_approved`. */
    problem: z.string(),
    /** The route the problem is about; null for gateway-wide problems. */
    routeId: z.uuid().nullable(),
  })
  .openapi("GatewayConfigInvalid");

export const gatewaySyncSchema = z
  .object({
    /** Opaque; pass as `since` to wait for the next change. */
    cursor: z.string(),
    /** The newest signed configuration; null before the first one or while not configured. */
    configVersion: z.number().int().nullable(),
    configAt: z.iso.datetime().nullable(),
    generation: z.number().int().nonnegative(),
    agents: z.array(
      z.object({
        agentId: z.string(),
        /** Reported within the last two minutes. */
        online: z.boolean(),
        appliedVersion: z.number().int().nullable(),
        accessGeneration: z.number().int().nullable(),
        lastSeenAt: z.iso.datetime(),
        lastError: z.string().nullable(),
        /** This viewer's routes the agent does not serve, and why (e.g. `wan_disabled`). */
        routeErrors: z.array(z.object({ routeId: z.uuid(), code: z.string() })),
        /** The Portal release the agent runs; null from agents that do not say. */
        agentVersion: z.string().nullable(),
        /** It cannot read the access-state format this Portal sends: update its image. */
        outdated: z.boolean(),
      }),
    ),
    /** This viewer's routes left out of the newest configuration, and why. */
    notServed: z.array(z.object({ routeId: z.uuid(), code: z.string() })),
    /**
     * Served, with a known gap: `member_dns_pending` for an INTERNAL personal-address route whose
     * prefix has no DNS records yet (個人網址).
     */
    warnings: z.array(z.object({ routeId: z.uuid(), code: z.string() })),
  })
  .openapi("GatewaySync");

export const revertRouteSchema = z
  .object({
    toRevision: z.number().int().positive(),
    /** The route's current revision; anything else answers 409. */
    expectedRevision: z.number().int().positive(),
  })
  .strict()
  .openapi("RevertAppRoute");

export const routeRevisionSchema = z
  .object({
    revision: z.number().int().positive(),
    /** Fields this revision changed; empty for the first one. */
    changed: z.array(z.string()),
    source: z.enum(["WEB", "CLI", "LEASE", "REVERT", "SYSTEM", "MIGRATION", "MACHINE", "API"]),
    actor: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    createdAt: z.iso.datetime(),
    /** The route as it was saved; null when it cannot be read any more. */
    snapshot: routeSnapshotSchema.nullable(),
  })
  .openapi("AppRouteRevision");

export const routeHistorySchema = z
  .object({
    revisions: z.array(routeRevisionSchema),
    /** Pass as `cursor` for older revisions; null at the end. */
    nextCursor: z.number().int().nullable(),
  })
  .openapi("AppRouteHistory");

export const appRoutesOverviewSchema = z
  .object({
    /** Publishing needs the suffix, signing key and agent token. */
    configured: z.boolean(),
    wanAddress: z.ipv4().nullable(),
    wanConfigured: z.boolean(),
    allowAnyUpstream: z.boolean(),
    suffix: z.string().nullable(),
    /** Suffix for INTERNAL routes; equals `suffix` when no separate one is configured. */
    internalSuffix: z.string().nullable(),
    /** INFRA routes live under it (administrators only); null when no INFRA zone is set up. */
    infraSuffix: z.string().nullable(),
    /**
     * The caller's personal address prefix (個人網址, field name kept): their MEMBER routes are
     * `<label>.<namespace>.<suffix>`.
     */
    namespace: z.string(),
    /** Whether the caller may choose LAB or INFRA (administrators). */
    zonesAllowed: z.boolean(),
    /** Custom domains under these only administrators set (APP_ROUTE_LAB_DOMAINS). */
    labDomains: z.array(z.string()),
    /** Whether this person may set or change a custom domain under `labDomains`. */
    labDomainsAllowed: z.boolean(),
    accessPeople: z
      .array(z.object({ id: z.uuid(), displayName: z.string(), username: z.string() }))
      .optional(),
    roles: z.array(z.object({ key: z.string(), label: z.string() })),
    networks: z.array(upstreamNetworkSchema),
    routes: z.array(appRouteSchema),
    gateways: z.array(gatewayAgentSchema),
    /** Where the gateways stand, as `GET …/sync` answers it. */
    sync: gatewaySyncSchema,
  })
  .openapi("AppRoutesOverview");

/** Deprecated: publishing is gone, so the version is ignored. Kept for older CLIs. */
export const publishSchema = z
  .object({ expectedVersion: z.number().int().positive().nullable().optional() })
  .openapi("PublishGatewayConfig");

export const publishedSchema = z
  .object({ version: z.number().int(), routes: z.number().int() })
  .openapi("PublishedGatewayConfig");

export const agentConfigSchema = z
  .object({ version: z.number().int(), body: z.string(), signature: z.string() })
  .openapi("GatewayAgentConfig");

export const agentVersionSchema = z.string().regex(/^[A-Za-z0-9._+-]{1,40}$/);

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
    /** The Portal release the agent runs (e.g. `v0.1.85`); older agents do not send it. */
    agentVersion: agentVersionSchema.optional(),
    /** Sent by agents before this release, until their image is updated; ignored. */
    accessFormats: z.array(z.number().int()).max(10).optional(),
  })
  .strict()
  .openapi("GatewayAgentReport");

/** Attach an existing OIDC/SAML app to a route; the pair is listed as one entry. */
export const routeSsoLinkSchema = z
  .object({ applicationId: z.uuid() })
  .strict()
  .openapi("RouteSsoLink");

/** A deletion takes effect at once, like every route change. */
export const routeDeletedSchema = z
  .object({
    ok: z.literal(true),
    /** The gateway configuration without it; null while the gateway is not configured. */
    gatewayVersion: z.number().int().nullable(),
    /** The configuration could not be compiled yet; retried within 30 s. */
    removalPending: z.boolean(),
    receipt: changeReceiptSchema.nullable(),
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
    /** An IP or a Service name, validated exactly like a route upstream. */
    host: z.string().trim().min(2).max(253),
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
    /**
     * A plain-words note on the results, or null: set when a cluster address (a Service name
     * or a pod/Service IP) was refused by every gateway that answered, which usually means
     * its NetworkPolicy admits only the ingress, not the probe.
     */
    hint: z.string().nullable(),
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
