import { randomBytes } from "node:crypto";
import { Resolver } from "node:dns/promises";
import { isIP } from "node:net";
import { appendFile, mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { hostname, networkInterfaces } from "node:os";
import { setTimeout as pause } from "node:timers/promises";
import { connect } from "node:tls";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  ACCESS_STATE_MAX_AGE_MS,
  AccessIndex,
  checkAccess,
  cookieNames,
  digestHex,
  guestSchema,
  parseAccessState,
  readCookie,
  MAINTENANCE_PAGE,
  TokenLimiter,
  userSchema,
  type AccessGuest,
  type AccessSession,
  type AccessState,
  type AccessUser,
} from "./gateway-access.ts";
import {
  accessDeltaSchema,
  applyDelta,
  changesIdentities,
  type AccessDelta,
} from "./access-delta.ts";
import { reservedPath, ReservedLimiter, type Tombstones } from "./reserved-paths.ts";
import { PolicyTable } from "./access-policy.ts";
import { IdentitySigner, unsealIdentityKey } from "./gateway-identity.ts";
import {
  renderTraefik,
  routeRoutingHash,
  routingProjection,
  type RenderOptions,
  type RoutingProjection,
} from "./gateway-routing.ts";
import { TraefikWriter } from "./traefik-writer.ts";
import { recordCallback, recordCheck, serveAgentMetrics } from "./agent-metrics.ts";
import { serviceResolver, type ServiceResolver } from "./cluster-dns.ts";
import {
  probeBatchSchema,
  refusedOutcome,
  runProbe,
  type ProbeJob,
  type ProbeOutcome,
} from "./probe-check.ts";
import {
  candidateProblem,
  configIssues,
  directHost,
  hostAddresses,
  upstreamProblem,
  serviceName,
  serviceNames,
  type ServiceResolutions,
  parseCidr,
  parseCidrList,
  parseGatewayConfig,
  targetProblem,
  verifyConfig,
  type Cidr,
  type GatewayConfig,
  type GatewayRoute,
} from "./gateway-config.ts";
import { messagePage } from "../../lib/html-page.ts";

/**
 * Apps-gateway agent serving Traefik. It follows Portal's state stream (signed configuration
 * and access state on one long poll), verifies the signature and every invariant again, never
 * goes back to an older version, and keeps both in memory for the access check. Traefik's
 * dynamic file is replaced atomically, and only when routing changes. The last applied copies
 * are kept on disk, so the gateway keeps serving them when Portal is unreachable or after a
 * restart.
 */

const settingsSchema = z.object({
  PORTAL_INTERNAL_URL: z.url(),
  /** Where browsers sign in (the gateway redirects there). */
  PORTAL_PUBLIC_ORIGIN: z.url(),
  GATEWAY_AGENT_TOKEN: z.string().min(32),
  GATEWAY_CONFIG_PUBLIC_KEY: z.string().min(40),
  GATEWAY_DYNAMIC_FILE: z.string().default("/etc/traefik/dynamic/apps.yaml"),
  GATEWAY_STATE_DIR: z.string().default("/var/lib/gateway-agent"),
  GATEWAY_AGENT_ID: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/)
    .default(hostname().slice(0, 64)),
  /** Heartbeat: report, certificate and ingress checks. Changes arrive on the stream at once. */
  GATEWAY_POLL_SECONDS: z.coerce.number().int().min(5).max(600).default(15),
  GATEWAY_MAINTENANCE_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
  // Legacy standalone defaults to loopback; independent deployment binds its private Service.
  GATEWAY_MAINTENANCE_BIND: z.string().default("127.0.0.1"),
  GATEWAY_MAINTENANCE_URL: z.url().optional(),
  /** Prometheus metrics, on their own port (no visitor path reaches it); 0 turns it off. */
  GATEWAY_METRICS_PORT: z.coerce.number().int().min(0).max(65535).default(9464),
  /** Access check and sign-in callback, with a configurable local or private-Service URL. */
  GATEWAY_AUTH_PORT: z.coerce.number().int().min(1).max(65535).default(8082),
  GATEWAY_AUTH_URL: z.url().optional(),
  GATEWAY_WAN_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  GATEWAY_CERT_RESOLVER: z.string().default("letsencrypt"),
  // Custom domains outside GATEWAY_DNS_CERT_DOMAINS get their certificate from this HTTP-01
  // resolver (unset: from GATEWAY_CERT_RESOLVER, as before).
  GATEWAY_HTTP_CERT_RESOLVER: z.string().min(1).optional(),
  // Zones GATEWAY_CERT_RESOLVER proves by DNS (comma separated, e.g. `hsulab.net`).
  GATEWAY_DNS_CERT_DOMAINS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((domain) => domain.trim().toLowerCase())
        .filter(Boolean),
    ),
  /** The release of this image (set at build); reported so Portal can tell an outdated agent (and hold a release that needs a newer one). */
  PORTAL_VERSION: z
    .string()
    .regex(/^[A-Za-z0-9._+-]{1,40}$/)
    .optional()
    .catch(undefined),
  /** Traefik's local or shared-Service TLS entrypoint for wildcard certificate expiry. */
  GATEWAY_TLS_PROBE: z
    .string()
    .regex(/^[A-Za-z0-9.-]+:\d{1,5}$/)
    .default("127.0.0.1:8443"),
  GATEWAY_BLOCKED_CIDRS: z.string().optional(),
  /** Approved headless Service selecting every shared ingress pod, including unready pods. */
  GATEWAY_INGRESS_POD_HOST: z.hostname().optional(),
  /**
   * The HsuLab Connect relay's HTTP listener for machine routes (tunnel, and the fallback of
   * `auto`). Only this setting names it; signed configuration never does. Unset: those routes
   * are quarantined here (`relay_not_configured`).
   */
  GATEWAY_RELAY_URL: z.url({ protocol: /^https?$/ }).optional(),
});
type Settings = z.infer<typeof settingsSchema>;

export type Signed = { version: number; body: string; signature: string };

/** Age at which the agent asks Portal for a newly signed access state. */
const ACCESS_RENEW_AGE_MS = ACCESS_STATE_MAX_AGE_MS / 2;
/** Least time between two such requests once one has succeeded. */
const ACCESS_RENEW_GAP_MS = 30_000;
/**
 * Portal restarts (rolling releases) briefly drop the connection. A failure to reach Portal is
 * reported only once it has lasted this long; the held state keeps serving meanwhile, and a
 * state that actually ages out is reported as `access_state_stale` regardless.
 */
export const PORTAL_OUTAGE_GRACE_MS = 90_000;

/** Errors that only mean Portal could not be reached; signature or policy refusals never match. */
export const isOutage = (error: string | null) =>
  error === "portal: access state unavailable" ||
  error === "portal: unreachable (keeping the applied configuration)" ||
  /^portal: (access state )?HTTP \d+$/.test(error ?? "");

/** Remembers when an outage began so a brief one never reaches the heartbeat. */
export function outageTracker(graceMs = PORTAL_OUTAGE_GRACE_MS) {
  let since: number | null = null;
  return {
    fail(now = Date.now()) {
      since ??= now;
    },
    ok() {
      since = null;
    },
    lasting(now = Date.now()) {
      return since !== null && now - since >= graceMs;
    },
  };
}

/** Exact interface hosts protect this agent independently of Portal's signed policy. */
export function runtimeBlockedCidrs(
  blocked: string | undefined,
  interfaces = networkInterfaces(),
): string {
  const hosts = Object.values(interfaces).flatMap((entries) =>
    (entries ?? []).map(
      ({ address, family }) => `${address.split("%")[0]}/${family === "IPv4" ? 32 : 128}`,
    ),
  );
  return [blocked, ...hosts].filter(Boolean).join(",");
}

/** Resolve both address families; partial DNS failures cannot silently omit self targets. */
export async function discoverIngressCidrs(
  hosts: string[],
  query?: (host: string, family: 4 | 6) => Promise<string[]>,
): Promise<string> {
  const resolver = new Resolver({ timeout: 2000, tries: 1 });
  const resolve =
    query ?? ((host, family) => (family === 4 ? resolver.resolve4(host) : resolver.resolve6(host)));
  const addresses = await Promise.all(
    [...new Set(hosts)].map(async (host) => {
      const replies = await Promise.allSettled([resolve(host, 4), resolve(host, 6)]);
      const ips: string[] = [];
      for (const reply of replies) {
        if (reply.status === "fulfilled") ips.push(...reply.value);
        else if (
          !(
            reply.reason &&
            typeof reply.reason === "object" &&
            "code" in reply.reason &&
            reply.reason.code === "ENODATA"
          )
        )
          throw new Error("Ingress DNS unavailable");
      }
      if (!ips.length || ips.some((address) => !isIP(address)))
        throw new Error("Ingress DNS has no valid addresses");
      return ips.map((address) => `${address}/${isIP(address) === 4 ? 32 : 128}`);
    }),
  );
  return addresses.flat().join(",");
}

export type RouteError = { routeId: string; code: string };

/**
 * Machine upstreams as this agent can serve them. A direct candidate is checked again against
 * the signed networks and the local blocks; one that fails is dropped, so the route falls back
 * to the relay (`direct_unavailable`, reported but still served). A route that needs the relay
 * where none is configured is quarantined (`relay_not_configured`).
 */
export function resolveMachineRoutes(
  config: GatewayConfig,
  blocked: readonly Cidr[],
  relayConfigured: boolean,
): { config: GatewayConfig; quarantined: RouteError[]; degraded: RouteError[] } {
  const approved = config.networks
    .map(parseCidr)
    .filter((network): network is Cidr => network !== null);
  const quarantined: RouteError[] = [];
  const degraded: RouteError[] = [];
  const routes = config.routes.map((route): GatewayRoute => {
    const upstream = route.upstream;
    if (upstream.kind !== "machine") return route;
    let next = upstream;
    const refused =
      upstream.mode !== "tunnel" &&
      upstream.directCandidate !== undefined &&
      candidateProblem(upstream.directCandidate, approved, blocked, config.allowAnyUpstream);
    if (refused) {
      const { directCandidate: _dropped, ...rest } = upstream;
      next = rest;
    }
    const direct = next.mode !== "tunnel" && next.directCandidate !== undefined;
    const needsRelay = next.mode !== "direct" || !direct;
    if (needsRelay && !relayConfigured)
      quarantined.push({ routeId: route.id, code: "relay_not_configured" });
    else if (upstream.mode === "direct" && !direct)
      degraded.push({ routeId: route.id, code: "direct_unavailable" });
    else if (refused) degraded.push({ routeId: route.id, code: "direct_unavailable" });
    return next === upstream ? route : { ...route, upstream: next };
  });
  return { config: { ...config, routes }, quarantined, degraded };
}

/**
 * Decides whether a signed configuration may replace what is applied. Returns the configuration
 * (format 2, whichever format was signed, with machine upstreams as served here) with the
 * routes this agent cannot serve, or why it was refused as a whole (the applied one then stays
 * in place). A route-level problem, local or not, only quarantines that route: one bad route
 * never freezes every other change. `degraded` routes are served, with a reported problem.
 */
export function acceptConfig(
  signed: Signed,
  appliedVersion: number | null,
  publicKey: string,
  blocked: string | undefined,
  wanEnabled = false,
  relayConfigured = false,
  resolutions: ServiceResolutions = new Map(),
):
  | { config: GatewayConfig; quarantined: RouteError[]; degraded: RouteError[] }
  | { refused: string } {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return { refused: "bad_signature" };
  let parsed: GatewayConfig;
  try {
    parsed = parseGatewayConfig(JSON.parse(signed.body));
  } catch {
    return { refused: "bad_schema" };
  }
  if (parsed.version !== signed.version) return { refused: "version_mismatch" };
  // A replayed or restored older version never replaces a newer one.
  if (appliedVersion !== null && parsed.version < appliedVersion)
    return { refused: "older_version" };
  const blocks = parseCidrList(blocked);
  const issues = configIssues(parsed, blocks, resolutions);
  if (issues.global.length) return { refused: `invalid: ${issues.global[0]}` };
  const quarantined = new Map<string, string>();
  for (const issue of issues.routes)
    if (!quarantined.has(issue.routeId)) quarantined.set(issue.routeId, issue.code);
  if (!wanEnabled)
    for (const route of parsed.routes)
      if (route.ingress === "WAN" && !quarantined.has(route.id))
        quarantined.set(route.id, "wan_disabled");
  const machines = resolveMachineRoutes(parsed, blocks, relayConfigured);
  for (const error of machines.quarantined)
    if (!quarantined.has(error.routeId)) quarantined.set(error.routeId, error.code);
  const byRoute = (a: RouteError, b: RouteError) => (a.routeId < b.routeId ? -1 : 1);
  return {
    config: machines.config,
    quarantined: [...quarantined].map(([routeId, code]) => ({ routeId, code })).sort(byRoute),
    degraded: machines.degraded.filter((error) => !quarantined.has(error.routeId)).sort(byRoute),
  };
}

/**
 * The Service names a signed configuration routes to, resolved now; checked again on every
 * apply and recheck (each heartbeat), so a name that starts resolving somewhere forbidden is
 * quarantined within one tick. Unverified or unreadable bodies name nothing.
 */
export async function signedServiceResolutions(
  signed: Signed,
  publicKey: string,
  resolver: ServiceResolver = serviceResolver,
): Promise<ServiceResolutions> {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return new Map();
  let names: string[];
  try {
    names = serviceNames(
      parseGatewayConfig(JSON.parse(signed.body)).routes.map((route) =>
        route.upstream.kind === "address" ? route.upstream.host : null,
      ),
    );
  } catch {
    return new Map();
  }
  return names.length ? resolver.resolve(names) : new Map();
}

/**
 * Replaces a file so readers see the old or the new contents, never a part, and a crash leaves
 * one of them on disk: a uniquely named temporary file, flushed before the rename, and the
 * directory flushed after it.
 */
export async function writeAtomically(path: string, contents: string, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  const file = await open(temporary, "wx", mode);
  try {
    await file.writeFile(contents);
    // Preserve the intended sharing mode even with a restrictive process umask.
    await file.chmod(mode);
    await file.sync();
  } catch (error) {
    await file.close();
    await rm(temporary, { force: true });
    throw error;
  }
  await file.close();
  try {
    await rename(temporary, path);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
  const directory = await open(dirname(path), "r").catch(() => null);
  // Not every platform can flush a directory; the rename itself is already atomic.
  await directory?.sync().catch(() => undefined);
  await directory?.close();
}

/**
 * Expiry of the certificate Traefik serves for the suffix, read over a local TLS handshake
 * (Traefik keeps acme.json private to itself). Null until a real wildcard certificate is served.
 */
function certificateExpiry(probe: string, suffix: string | null): Promise<string | null> {
  if (!suffix) return Promise.resolve(null);
  const [host = "127.0.0.1", port = "8443"] = probe.split(":");
  return new Promise((resolve) => {
    const socket = connect({
      host,
      port: Number(port),
      servername: `gateway-probe.${suffix}`,
      rejectUnauthorized: false,
      timeout: 5000,
    });
    const done = (value: string | null) => {
      socket.destroy();
      resolve(value);
    };
    socket.once("secureConnect", () => {
      const certificate = socket.getPeerCertificate();
      const names = certificate.subjectaltname ?? "";
      done(
        names.split(", ").includes(`DNS:*.${suffix}`) && certificate.valid_to
          ? new Date(certificate.valid_to).toISOString()
          : null,
      );
    });
    socket.once("timeout", () => done(null));
    socket.once("error", () => done(null));
  });
}

/** Probes run at once by one agent; more in the same moment are skipped (Portal times them out). */
export const PROBE_CONCURRENCY = 8;

/**
 * Runs a probe unless this agent's own hard blocks (interface addresses, operator blocks,
 * discovered ingress pods) refuse its target; Portal checked the approved networks already.
 * A Service name is resolved here and checked like a route's (Service range, hard blocks), and
 * the probe connects to the address it checked, never to a second lookup.
 */
export async function probeLocally(
  job: ProbeJob,
  blocked: string,
  run: (job: ProbeJob) => Promise<ProbeOutcome> = runProbe,
  resolver: ServiceResolver = serviceResolver,
): Promise<ProbeOutcome> {
  let target = job;
  try {
    const blocks = parseCidrList(blocked);
    const service = serviceName(job.host);
    if (service) {
      const resolutions = await resolver.resolve([service.name]);
      if (upstreamProblem(service.name, [], blocks, true, resolutions)) return refusedOutcome(job);
      target = { ...job, host: hostAddresses(service.name, resolutions)![0]! };
    } else if (targetProblem(job.host, [], blocks, true)) return refusedOutcome(job);
  } catch {
    return refusedOutcome(job);
  }
  return run(target);
}

export { settingsSchema as agentSettingsSchema };

export type SignedAccess = { generation: number; body: string; signature: string };

/** A signed access state at the current or newer generation; null when refused. */
export function acceptAccess(
  signed: SignedAccess,
  current: number | null,
  publicKey: string,
  now = Date.now(),
): AccessState | null {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return null;
  try {
    const state = parseAccessState(JSON.parse(signed.body));
    if (state.generation !== signed.generation) return null;
    if (current !== null && state.generation < current) return null;
    if (Date.parse(state.issuedAt) > now) return null;
    return state;
  } catch {
    return null;
  }
}

/** A signed delta this agent may apply (verified, not from the future); null when refused. */
export function acceptDelta(
  signed: SignedAccess,
  publicKey: string,
  now = Date.now(),
): AccessDelta | null {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return null;
  try {
    const parsed = accessDeltaSchema.safeParse(JSON.parse(signed.body));
    if (!parsed.success || parsed.data.generation !== signed.generation) return null;
    if (Date.parse(parsed.data.issuedAt) > now) return null;
    return parsed.data;
  } catch {
    return null;
  }
}

/**
 * The identity signer for an accepted state, or null when it carries no key (Portal without
 * identity support) or one this agent cannot open (sealed for another agent token).
 */
export function identitySigner(
  state: Pick<AccessState, "identityKey">,
  agentToken: string,
  issuer: string,
): IdentitySigner | null {
  if (!state.identityKey) return null;
  const key = unsealIdentityKey(state.identityKey.sealed, state.identityKey.kid, agentToken);
  return key ? new IdentitySigner(key, state.identityKey.kid, issuer) : null;
}

const callbackPage = messagePage({
  layout: "notice",
  title: "登入連結已失效",
  message: "請回到原本的網址重新開啟。",
});

const signedConfigSchema = z.object({
  version: z.number().int(),
  body: z.string(),
  signature: z.string(),
});
const signedAccessSchema = z.object({
  generation: z.number().int(),
  body: z.string(),
  signature: z.string(),
});
/** One reply of Portal's state stream; every part is optional. */
export const streamReplySchema = z.object({
  config: signedConfigSchema.optional(),
  access: signedAccessSchema
    .extend({ digest: z.string().optional(), delta: z.literal(true).optional() })
    .optional(),
  probes: probeBatchSchema.optional(),
});

/** Portal's answer to a redeemed sign-in code: a session for a member or an external person. */
export const redeemReplySchema = z.object({
  token: z.string().min(32),
  hash: z.string(),
  expiresAt: z.number().int(),
  generation: z.number().int().nonnegative().optional(),
  returnUrl: z.url(),
  /** False: 「只在這次」, a cookie that ends with the browser session. */
  persistent: z.boolean().default(true),
  principal: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("member"), user: userSchema }),
      z.object({ kind: z.literal("guest"), guest: guestSchema }),
    ])
    .optional(),
  /** Portals before external people. */
  user: userSchema.optional(),
});

/** The stream's query: the acks, and what not to send again. */
export function streamQuery(state: {
  agentId: string;
  applied: number | null;
  /** The newest configuration received, applied or refused: Portal does not resend it. */
  seen: number | null;
  access: { generation: number; digest: string } | null;
  probe: number;
  /** Ask for a (possibly empty) delta now: it renews the held state's age. */
  renew?: boolean;
  /** The release this agent runs, when the image says. */
  version?: string;
}): string {
  const query = new URLSearchParams({
    agent: state.agentId,
    probe: String(state.probe),
  });
  if (state.version) query.set("version", state.version);
  if (state.applied !== null) query.set("config", String(state.applied));
  if (state.seen !== null && state.seen !== state.applied) query.set("seen", String(state.seen));
  if (state.access) {
    query.set("access", String(state.access.generation));
    query.set("digest", state.access.digest);
    query.set("delta", "1");
    if (state.renew) query.set("renew", "1");
  }
  return query.toString();
}

/** A session signed in at this agent, before an access state that has decided it arrives. */
export type LocalSession = {
  /** The access generation that includes (or dropped) it, from Portal; null from older ones. */
  generation: number | null;
  at: number;
  row: AccessSession;
  principal: AccessUser | AccessGuest;
};

const decidedBy = (index: AccessIndex, entry: LocalSession) =>
  entry.generation !== null ? index.generation >= entry.generation : index.issuedAt > entry.at;

/**
 * Carries local sign-ins into a newly accepted state until a state built at their generation or
 * later has decided them (included, or dropped as revoked). The signing time decides nothing:
 * Portal may sign an older generation after the sign-in.
 */
export function keepLocalSessions(next: AccessIndex, local: Map<string, LocalSession>) {
  for (const [hash, entry] of local) {
    if (decidedBy(next, entry)) local.delete(hash);
    else if (!next.sessions.has(hash)) next.addSession(entry.row, entry.principal);
  }
}

/**
 * After a delta: local sign-ins it decided are settled. One the delta kept is in its `put`; one
 * it did not keep (revoked meanwhile) leaves the index.
 */
export function settleLocalSessions(
  index: AccessIndex,
  delta: AccessDelta,
  local: Map<string, LocalSession>,
) {
  const kept = new Set(delta.ops.sessions.put.map((row) => row.hash));
  for (const [hash, entry] of local) {
    if (!decidedBy(index, entry)) continue;
    local.delete(hash);
    if (!kept.has(hash)) index.sessions.delete(hash);
  }
}

const routeErrorsKey = (errors: readonly RouteError[]) =>
  errors.map((error) => `${error.routeId}:${error.code}`).join(",");

export async function runAgent(settings: Settings) {
  const stopping = new AbortController();
  const wait = (ms: number) => pause(ms, undefined, { signal: stopping.signal }).catch(() => {});
  const lastGood = join(settings.GATEWAY_STATE_DIR, "last-good.json");
  const lastAccess = join(settings.GATEWAY_STATE_DIR, "access.json");
  /** Signed deltas applied since `access.json`, one per line, replayed at boot. */
  const accessDeltas = join(settings.GATEWAY_STATE_DIR, "access-deltas.jsonl");
  const authUrl = (
    settings.GATEWAY_AUTH_URL ??
    `http://${settings.GATEWAY_MAINTENANCE_BIND}:${settings.GATEWAY_AUTH_PORT}`
  ).replace(/\/$/, "");
  const maintenanceUrl =
    settings.GATEWAY_MAINTENANCE_URL ?? `http://127.0.0.1:${settings.GATEWAY_MAINTENANCE_PORT}`;
  const options: RenderOptions = {
    authUrl,
    certResolver: settings.GATEWAY_CERT_RESOLVER,
    httpCertResolver: settings.GATEWAY_HTTP_CERT_RESOLVER,
    dnsCertDomains: settings.GATEWAY_DNS_CERT_DOMAINS,
    relayUrl: settings.GATEWAY_RELAY_URL?.replace(/\/$/, ""),
  };
  const writer = new TraefikWriter({
    path: settings.GATEWAY_DYNAMIC_FILE,
    render: (projection) => `${JSON.stringify(renderTraefik(projection, options), null, 2)}\n`,
    write: (path, contents) => writeAtomically(path, contents, 0o640),
  });
  writer.onWritten = () => settleRouting();
  let applied: GatewayConfig | null = null;
  let appliedSigned: Signed | null = null;
  /** The compiled policy of `applied`, swapped in one assignment. */
  let policy: PolicyTable | null = null;
  /** The newest signed configuration received (applied or refused), re-checked every tick. */
  let received: Signed | null = null;
  /** Quarantined routes of `applied`, and served routes with a problem (no direct path). */
  let quarantined: RouteError[] = [];
  let degraded: RouteError[] = [];
  /** What `applied` asks Traefik to route, and the newest version whose routing it does. */
  let desiredRouting: RoutingProjection | null = null;
  let routedVersion: number | null = null;
  /** As reported: quarantined routes, plus routes whose routing Traefik's file still lacks. */
  let routeErrors: RouteError[] = [];
  /**
   * Called when the policy or the file changes. A version counts as applied (acked and reported)
   * only once Traefik's file routes it; until then its routes answer 503 (`route_updating`).
   */
  function settleRouting() {
    if (!applied || !desiredRouting) return;
    if (writer.holds(desiredRouting)) routedVersion = applied.version;
    const unrouted: RouteError[] = [];
    if (writer.lastError) {
      const file = new Map(
        (writer.file?.routes ?? []).map((route) => [route.id, routeRoutingHash(route)]),
      );
      for (const route of desiredRouting.routes)
        if (file.get(route.id) !== routeRoutingHash(route))
          unrouted.push({ routeId: route.id, code: "routing_not_applied" });
    }
    const next = [...quarantined, ...degraded, ...unrouted].sort((a, b) =>
      a.routeId < b.routeId ? -1 : 1,
    );
    const changed = routeErrorsKey(next) !== routeErrorsKey(routeErrors);
    routeErrors = next;
    if (changed && started) void report();
  }
  /** Set once the servers run: reports before that are left to the first tick. */
  let started = false;
  let lastError: string | null = null;
  let access: AccessIndex | null = null;
  let accessError: string | null = null;
  let identity: IdentitySigner | null = null;
  let identityError: string | null = null;
  const accessOutage = outageTracker();
  const configOutage = outageTracker();
  let ingressBlocks: ReturnType<typeof parseCidrList> | null = null;
  /** What the applied configuration's Service names resolved to when it was last checked. */
  let resolutions: ServiceResolutions = new Map();
  let ingressError: string | null = null;
  async function refreshIngress() {
    if (!settings.GATEWAY_INGRESS_POD_HOST) return;
    try {
      const hosts = [
        settings.GATEWAY_INGRESS_POD_HOST,
        settings.GATEWAY_TLS_PROBE.split(":")[0]!,
        new URL(authUrl).hostname,
        new URL(maintenanceUrl).hostname,
      ];
      const discovered = await discoverIngressCidrs(hosts);
      ingressBlocks = parseCidrList(
        runtimeBlockedCidrs([settings.GATEWAY_BLOCKED_CIDRS, discovered].filter(Boolean).join(",")),
      );
      ingressError = null;
    } catch {
      ingressBlocks = null;
      ingressError = "ingress_discovery_unavailable";
    }
  }
  const limiter = new TokenLimiter();
  const reservedLimiter = new ReservedLimiter();
  const usage = new Map<string, { count: number; lastUsedAt: number }>();
  /** Sign-outs Portal has not acknowledged yet; sent in the background, retried. */
  const revokeQueue = new Set<string>();
  let revoking = false;
  async function flushRevokes() {
    if (revoking || !revokeQueue.size) return;
    revoking = true;
    const hashes = [...revokeQueue].slice(0, 500);
    try {
      const reply = await fetch(`${portal}/api/v1/gateway-agent/sessions/revoke`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ hashes }),
        signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
      });
      if (reply.ok) for (const hash of hashes) revokeQueue.delete(hash);
    } catch {
      /* Retried on the next sign-out or tick; the tombstone keeps it out meanwhile. */
    } finally {
      revoking = false;
    }
  }
  /** Sign-out from `/_hsulab/logout`: out of memory now, out of Portal soon after. */
  function signOut(hash: string, expiresAt: number) {
    access?.sessions.delete(hash);
    local.delete(hash);
    tombstones.set(hash, expiresAt);
    revokeQueue.add(hash);
    void flushRevokes();
  }
  /** Sessions signed in here, kept until a state issued after them includes or drops them. */
  const local = new Map<string, LocalSession>();

  /**
   * Verifies and applies a signed configuration: the policy swaps at once, Traefik's file follows
   * only when routing changed. `recheck` applies a held copy again, against the current local
   * conditions (ingress blocks); the same version is then only re-quarantined.
   */
  async function apply(signed: Signed, source: "portal" | "disk" | "recheck") {
    // Whatever Portal sent last, even an older version (refused below): it is not sent again.
    if (source === "portal") received = signed;
    else if (source === "disk") received ??= signed;
    // Without proof of the ingress pods' own addresses nothing new is applied (see tick).
    if (settings.GATEWAY_INGRESS_POD_HOST && !ingressBlocks) return;
    const resolved = await signedServiceResolutions(signed, settings.GATEWAY_CONFIG_PUBLIC_KEY);
    const decision = acceptConfig(
      signed,
      applied?.version ?? null,
      settings.GATEWAY_CONFIG_PUBLIC_KEY,
      [
        runtimeBlockedCidrs(settings.GATEWAY_BLOCKED_CIDRS),
        ...(ingressBlocks ?? []).map((cidr) => cidr.text),
      ]
        .filter(Boolean)
        .join(","),
      settings.GATEWAY_WAN_ENABLED,
      Boolean(settings.GATEWAY_RELAY_URL),
      resolved,
    );
    if ("refused" in decision) {
      lastError = `${source === "disk" ? "disk" : "portal"}: ${decision.refused}`;
      return;
    }
    const isNew = applied?.version !== decision.config.version;
    const quarantine = new Map(decision.quarantined.map((error) => [error.routeId, error.code]));
    policy = new PolicyTable(decision.config, quarantine);
    resolutions = resolved;
    applied = decision.config;
    appliedSigned = signed;
    // A refusal is resolved; an ongoing Portal outage is not (the tick re-checks the held copy).
    if (!isOutage(lastError)) lastError = null;
    desiredRouting = routingProjection(decision.config, new Set(quarantine.keys()));
    writer.update(desiredRouting);
    quarantined = decision.quarantined;
    degraded = decision.degraded;
    settleRouting();
    if (isNew) {
      if (source === "portal") await writeAtomically(lastGood, JSON.stringify(signed));
      process.stdout.write(
        `Applied gateway configuration v${decision.config.version} (${source}${
          quarantined.length ? `, ${quarantined.length} route(s) quarantined` : ""
        }).\n`,
      );
    }
  }

  /** Deltas written to disk since the last full snapshot; many of them ask for a new one. */
  let deltasOnDisk = 0;
  let snapshotAt = 0;
  /** Sessions signed out here: gone from memory at once, kept out of later states until expiry. */
  const tombstones: Tombstones = new Map();
  const buryTombstones = (index: AccessIndex) => {
    const now = Date.now();
    for (const [hash, until] of tombstones)
      if (until <= now) tombstones.delete(hash);
      else index.sessions.delete(hash);
  };

  async function applyAccess(signed: SignedAccess, source: "portal" | "disk") {
    const state = acceptAccess(
      signed,
      access?.generation ?? null,
      settings.GATEWAY_CONFIG_PUBLIC_KEY,
    );
    if (!state) {
      accessError = `${source}: access state refused`;
      return false;
    }
    const next = new AccessIndex(state);
    keepLocalSessions(next, local);
    buryTombstones(next);
    access = next;
    accessError = null;
    // A new signer per state: cached assertions never outlive the data they were made from.
    identity = identitySigner(state, settings.GATEWAY_AGENT_TOKEN, settings.PORTAL_PUBLIC_ORIGIN);
    identityError = state.identityKey && !identity ? "identity_key_unusable" : null;
    if (source === "portal") {
      await writeAtomically(lastAccess, JSON.stringify(signed));
      await rm(accessDeltas, { force: true });
      deltasOnDisk = 0;
      snapshotAt = Date.now();
    }
    return true;
  }

  /** Applies a signed delta in place; false when it does not fit (a full snapshot is needed). */
  async function applyAccessDelta(signed: SignedAccess, source: "portal" | "disk") {
    const delta = acceptDelta(signed, settings.GATEWAY_CONFIG_PUBLIC_KEY);
    if (!delta || !access || !applyDelta(access, delta)) return false;
    settleLocalSessions(access, delta, local);
    buryTombstones(access);
    if (changesIdentities(delta)) {
      identity = identitySigner(
        access,
        settings.GATEWAY_AGENT_TOKEN,
        settings.PORTAL_PUBLIC_ORIGIN,
      );
      identityError = access.identityKey && !identity ? "identity_key_unusable" : null;
    }
    accessError = null;
    if (source === "portal") {
      // A torn last line (a crash mid-write) is skipped at boot; the state is then older, and
      // the stream sends what is missing.
      await appendFile(accessDeltas, `${JSON.stringify(signed)}\n`, { mode: 0o600 });
      deltasOnDisk += 1;
    }
    return true;
  }

  // Serve the last verified configuration and access state before Portal answers.
  await refreshIngress();
  try {
    await apply(JSON.parse(await readFile(lastGood, "utf8")) as Signed, "disk");
    // Traefik may be running already: give it the routes before anything else.
    await writer.flush();
  } catch {
    process.stdout.write("No stored gateway configuration yet.\n");
  }
  try {
    await applyAccess(JSON.parse(await readFile(lastAccess, "utf8")) as SignedAccess, "disk");
    const lines = await readFile(accessDeltas, "utf8").catch(() => "");
    for (const line of lines.split("\n").filter(Boolean)) {
      let signed: SignedAccess;
      try {
        signed = JSON.parse(line) as SignedAccess;
      } catch {
        break;
      }
      if (!(await applyAccessDelta(signed, "disk"))) break;
      deltasOnDisk += 1;
    }
  } catch {
    process.stdout.write("No stored access state yet; denying until Portal answers.\n");
  }

  const server = createServer((request, response) => {
    if (request.url === "/healthz") {
      response.writeHead(applied ? 200 : 503, { "content-type": "text/plain" });
      response.end(applied ? `v${applied.version}` : "no configuration");
      return;
    }
    response.writeHead(503, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": "300",
    });
    response.end(MAINTENANCE_PAGE);
  });
  server.listen(settings.GATEWAY_MAINTENANCE_PORT, settings.GATEWAY_MAINTENANCE_BIND);

  const headers = { authorization: `Bearer ${settings.GATEWAY_AGENT_TOKEN}` };
  const portal = settings.PORTAL_INTERNAL_URL.replace(/\/$/, "");

  function send(response: ServerResponse, status: number, head: Record<string, string>, body = "") {
    response.writeHead(status, head);
    response.end(body);
  }
  const header = (request: IncomingMessage) => (name: string) => {
    const value = request.headers[name];
    return Array.isArray(value) ? value.join(", ") : value;
  };

  /** Traefik's forwardAuth: memory lookups only, never a call to Portal. */
  function check(request: IncomingMessage, response: ServerResponse, url: URL) {
    const routeId = url.searchParams.get("route") ?? "";
    if (settings.GATEWAY_INGRESS_POD_HOST) {
      const route = policy?.routes.get(routeId)?.route;
      const direct = route ? directHost(route.upstream) : null;
      const addresses = direct ? hostAddresses(direct, resolutions) : [];
      if (
        !ingressBlocks ||
        !addresses ||
        addresses.some((address) => targetProblem(address, [], ingressBlocks!, true))
      ) {
        response.writeHead(503, {
          "content-type": "application/json",
          "cache-control": "no-store",
          "retry-after": "5",
        });
        response.end(
          JSON.stringify({
            error: ingressBlocks ? "ingress_self_target" : "ingress_discovery_unavailable",
          }),
        );
        return;
      }
    }
    const get = header(request);
    const result = checkAccess(
      policy,
      access,
      limiter,
      {
        routeId,
        routingHash: url.searchParams.get("r"),
        method: (get("x-forwarded-method") ?? "GET").toUpperCase(),
        proto: get("x-forwarded-proto") === "http" ? "http" : "https",
        host: (get("x-forwarded-host") ?? "").toLowerCase(),
        uri: get("x-forwarded-uri") ?? "/",
        accept: get("accept") ?? "",
        headers: get,
      },
      {
        portalOrigin: settings.PORTAL_PUBLIC_ORIGIN,
        now: Date.now(),
        newState: () => randomBytes(32).toString("base64url"),
        identity,
      },
    );
    if (result.tokenId) {
      const entry = usage.get(result.tokenId) ?? { count: 0, lastUsedAt: 0 };
      entry.count += 1;
      entry.lastUsedAt = Date.now();
      usage.set(result.tokenId, entry);
    }
    send(response, result.status, result.headers, result.body);
  }

  /** The end of a sign-in: Portal hands over a session for this browser on this app. */
  async function callback(request: IncomingMessage, response: ServerResponse, url: URL) {
    const get = header(request);
    const host = (get("host") ?? "").toLowerCase();
    const proto = get("x-forwarded-proto") === "http" ? "http" : "https";
    const route = policy?.servedOn(host)?.route;
    const names = cookieNames(proto === "https");
    const state = readCookie(get("cookie"), names.state);
    const code = url.searchParams.get("code") ?? "";
    const fail = () =>
      send(
        response,
        400,
        { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" },
        callbackPage,
      );
    if (!route || !state || !access) return fail();
    try {
      const reply = await fetch(`${portal}/api/v1/gateway-agent/redeem`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ code, state, routeId: route.id, host }),
        signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
      });
      if (reply.status !== 200) return fail();
      const data = redeemReplySchema.parse(await reply.json());
      const target = new URL(data.returnUrl);
      if (target.host !== host || data.hash !== digestHex(data.token)) return fail();
      const principal =
        data.principal ?? (data.user ? { kind: "member" as const, user: data.user } : null);
      if (!principal) return fail();
      const row: AccessSession = {
        hash: data.hash,
        route: route.id,
        kind: principal.kind,
        principal: principal.kind === "member" ? principal.user.id : principal.guest.id,
        expiresAt: data.expiresAt,
      };
      const who = principal.kind === "member" ? principal.user : principal.guest;
      access.addSession(row, who);
      local.set(data.hash, {
        generation: data.generation ?? null,
        at: Date.now(),
        row,
        principal: who,
      });
      const secure = proto === "https" ? "; Secure" : "";
      const maxAge = Math.max(0, Math.floor((data.expiresAt - Date.now()) / 1000));
      // 「只在這次」: no Max-Age, so the cookie ends with the browser session.
      const lifetime = data.persistent ? `; Max-Age=${maxAge}` : "";
      response.writeHead(303, {
        location: target.href,
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "set-cookie": [
          `${names.session}=${data.token}; Path=/; HttpOnly; SameSite=Lax${lifetime}${secure}`,
          `${names.state}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`,
        ],
      });
      response.end();
    } catch {
      fail();
    }
  }

  const auth = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://gateway.local");
    // Visitors reach this server through the `/_hsulab/` router: a path that URL parsing would
    // rewrite (dot segments, encoded dots) must not turn into `/check` or `/healthz`.
    if ((request.url ?? "/").split("?")[0] !== url.pathname)
      return send(response, 400, { "content-type": "text/plain" }, "ambiguous path");
    if (url.pathname === "/check") {
      const started = performance.now();
      check(request, response, url);
      recordCheck(
        url.searchParams.get("route") ?? "",
        response.statusCode,
        (performance.now() - started) / 1000,
      );
      return;
    }
    if (url.pathname === "/_hsulab/auth/callback") {
      response.once("finish", () =>
        recordCallback(
          response.statusCode === 303
            ? "success"
            : response.statusCode === 400
              ? "refused"
              : "error",
        ),
      );
      return void callback(request, response, url);
    }
    if (url.pathname.startsWith("/_hsulab/")) {
      const get = header(request);
      const forwarded = (get("x-forwarded-for") ?? "").split(",").map((part) => part.trim());
      const result = reservedPath({
        policy,
        access,
        method: (request.method ?? "GET").toUpperCase(),
        proto: get("x-forwarded-proto") === "http" ? "http" : "https",
        host: (get("host") ?? "").toLowerCase(),
        url,
        headers: get,
        client: forwarded.at(-1) || request.socket.remoteAddress || "unknown",
        now: Date.now(),
        portalOrigin: settings.PORTAL_PUBLIC_ORIGIN,
        newState: () => randomBytes(32).toString("base64url"),
        limiter: reservedLimiter,
        tombstones,
        signOut,
      });
      if (result) return send(response, result.status, result.headers, result.body);
    }
    if (url.pathname === "/healthz") {
      const fresh = (access?.fresh(Date.now()) ?? false) && !ingressError;
      return send(
        response,
        fresh ? 200 : 503,
        { "content-type": "text/plain" },
        ingressError ??
          (access
            ? `${fresh ? "access" : "stale access"} g${access.generation}`
            : "no access state"),
      );
    }
    send(response, 404, { "content-type": "text/plain" }, "not found");
  });
  auth.keepAliveTimeout = 65_000;
  auth.listen(settings.GATEWAY_AUTH_PORT, settings.GATEWAY_MAINTENANCE_BIND);
  const metricsServer = settings.GATEWAY_METRICS_PORT
    ? serveAgentMetrics(
        {
          applied: () => applied,
          routedVersion: () => routedVersion,
          access: () => access,
          routeErrors: () => routeErrors,
          portalReachable: () => !configOutage.lasting() && !accessOutage.lasting(),
          ingressOk: () => !ingressError,
        },
        settings.GATEWAY_METRICS_PORT,
        settings.GATEWAY_MAINTENANCE_BIND,
      )
    : null;

  let probesRunning = 0;
  /** Runs one queued probe in the background and posts its fixed-code result. */
  function startProbe(job: ProbeJob) {
    if (probesRunning >= PROBE_CONCURRENCY) return;
    probesRunning += 1;
    // Without proof of the ingress pods' own addresses, nothing is probed.
    const unproven = Boolean(settings.GATEWAY_INGRESS_POD_HOST && !ingressBlocks);
    const blocked = [
      runtimeBlockedCidrs(settings.GATEWAY_BLOCKED_CIDRS),
      ...(ingressBlocks ?? []).map((cidr) => cidr.text),
    ]
      .filter(Boolean)
      .join(",");
    void (unproven ? Promise.resolve(refusedOutcome(job)) : probeLocally(job, blocked))
      .then((outcome) =>
        fetch(`${portal}/api/v1/gateway-agent/probe-results`, {
          method: "POST",
          headers: { ...headers, "content-type": "application/json" },
          body: JSON.stringify({ agentId: settings.GATEWAY_AGENT_ID, probeId: job.id, ...outcome }),
          signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
        }),
      )
      .catch(() => {
        /* A lost result reads as missing; Portal's deadline finishes the probe. */
      })
      .finally(() => {
        probesRunning -= 1;
      });
  }

  // When a signed state was last accepted from Portal (local clock); never for a disk copy.
  let renewedAt = 0;
  // The newest probe this agent has been handed; probes arrive on the same long poll.
  let probeCursor = 0;
  /**
   * An empty reply means "unchanged" and never resets the state's age. Only a newly signed state
   * does, so one is requested (no `access` in the query, even at the same generation) once the
   * held copy is halfway to stale. The gap bounds requests if Portal's clock lags.
   */
  const renewDue = () => {
    const now = Date.now();
    return (
      !access ||
      (now - access.issuedAt >= ACCESS_RENEW_AGE_MS && now - renewedAt >= ACCESS_RENEW_GAP_MS)
    );
  };
  const portalFailed = (accessMessage: string, configMessage: string) => {
    accessOutage.fail();
    configOutage.fail();
    accessError = accessMessage;
    // A refusal stays visible; only an earlier outage is replaced.
    if (!lastError || isOutage(lastError)) lastError = configMessage;
  };
  const portalAnswered = () => {
    accessOutage.ok();
    configOutage.ok();
    if (isOutage(accessError)) accessError = null;
    if (isOutage(lastError)) lastError = null;
  };
  async function acceptAccessReply(
    signed: SignedAccess & { digest?: string | undefined; delta?: true | undefined },
  ) {
    if (signed.delta) {
      // A delta that does not fit what is held: the next round asks for a full snapshot.
      if (!(await applyAccessDelta(signed, "portal"))) {
        needFull = true;
        return;
      }
      renewedAt = Date.now();
      return;
    }
    if (!(await applyAccess(signed, "portal"))) return wait(2000);
    needFull = false;
    renewedAt = Date.now();
    // Portal resends a generation whose digest differs from the agent's; if the two ever
    // computed digests differently, this keeps that from becoming a tight loop.
    if (signed.digest !== undefined && signed.digest !== access?.digest) {
      accessError = "access_digest_mismatch";
      await wait(2000);
    }
  }
  /** Set when a delta did not fit, or the delta log grew long: ask for a full snapshot. */
  let needFull = false;
  const fullDue = () =>
    needFull || deltasOnDisk >= 100 || (snapshotAt > 0 && Date.now() - snapshotAt > 600_000);

  /** One round of the state stream: waits until Portal has something new (up to 25 s). */
  async function streamRound(): Promise<"ok" | "unsupported"> {
    const renew = renewDue();
    const full = fullDue();
    const reply = await fetch(
      `${portal}/api/v1/gateway-agent/stream?${streamQuery({
        agentId: settings.GATEWAY_AGENT_ID,
        applied: routedVersion,
        seen: received?.version ?? null,
        // Renewal is an (often empty) delta; only a log that grew long asks for everything.
        access: access && !full ? { generation: access.generation, digest: access.digest } : null,
        probe: probeCursor,
        renew,
        ...(settings.PORTAL_VERSION && { version: settings.PORTAL_VERSION }),
      })}`,
      { headers, signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(40_000)]) },
    );
    // A Portal of the previous release: use its separate endpoints for a while.
    if (reply.status === 404) return "unsupported";
    if (reply.status === 204) {
      portalAnswered();
      // A Portal without deltas does not renew on request: ask for the whole state next.
      if (renew) {
        needFull = true;
        await wait(2000);
      }
      return "ok";
    }
    if (reply.status !== 200) {
      portalFailed(`portal: access state HTTP ${reply.status}`, `portal: HTTP ${reply.status}`);
      await wait(2000);
      return "ok";
    }
    portalAnswered();
    const parsed = streamReplySchema.safeParse(await reply.json().catch(() => null));
    if (!parsed.success) {
      accessError = "portal: stream reply invalid";
      await wait(2000);
      return "ok";
    }
    const { config, access: signedAccess, probes } = parsed.data;
    if (probes) {
      probeCursor = Math.max(probeCursor, probes.cursor);
      for (const job of probes.probes) startProbe(job);
    }
    if (config) await apply(config, "portal");
    if (signedAccess) await acceptAccessReply(signedAccess);
    else if (renew) await wait(2000);
    return "ok";
  }

  /** Portal without `/stream` (previous release): configuration and access state separately. */
  async function legacyRound() {
    const held = received;
    const configReply = await fetch(
      `${portal}/api/v1/gateway-agent/config${held ? `?after=${held.version}` : ""}`,
      { headers, signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]) },
    );
    if (configReply.status === 200) await apply((await configReply.json()) as Signed, "portal");
    else if (configReply.status !== 204) lastError = `portal: HTTP ${configReply.status}`;
    const renew = renewDue();
    const after = !access || renew ? -1 : access.generation;
    const reply = await fetch(
      `${portal}/api/v1/gateway-agent/state?after=${after}&probe=${probeCursor}&identity=1`,
      { headers, signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(40_000)]) },
    );
    if (![200, 202, 204, 304].includes(reply.status)) {
      portalFailed(`portal: access state HTTP ${reply.status}`, `portal: HTTP ${reply.status}`);
      return wait(2000);
    }
    portalAnswered();
    if (reply.status === 202) {
      const batch = probeBatchSchema.safeParse(await reply.json().catch(() => null));
      if (!batch.success) return wait(2000);
      probeCursor = Math.max(probeCursor, batch.data.cursor);
      for (const job of batch.data.probes) startProbe(job);
    } else if (reply.status === 200) await acceptAccessReply((await reply.json()) as SignedAccess);
    else if (after === -1) await wait(2000);
  }

  /** Follows Portal: every change to configuration, access state or probes as it happens. */
  async function follow() {
    let legacyUntil = 0;
    while (!stopped) {
      try {
        if (Date.now() < legacyUntil) await legacyRound();
        else if ((await streamRound()) === "unsupported") legacyUntil = Date.now() + 300_000;
      } catch {
        if (stopped) break;
        portalFailed(
          "portal: access state unavailable",
          "portal: unreachable (keeping the applied configuration)",
        );
        await wait(2000);
      }
    }
  }

  async function flushUsage() {
    if (!usage.size) return;
    const items = [...usage].map(([tokenId, entry]) => ({
      tokenId,
      count: entry.count,
      lastUsedAt: new Date(entry.lastUsedAt).toISOString(),
    }));
    usage.clear();
    try {
      await fetch(`${portal}/api/v1/gateway-agent/usage`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ items }),
        signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
      });
    } catch {
      /* Usage is a convenience; a lost minute is acceptable. */
    }
  }

  async function report() {
    try {
      await fetch(`${portal}/api/v1/gateway-agent/report`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          agentId: settings.GATEWAY_AGENT_ID,
          appliedVersion: routedVersion,
          ...(settings.PORTAL_VERSION && { agentVersion: settings.PORTAL_VERSION }),
          error:
            [
              ingressError,
              identityError,
              writer.lastError,
              !access
                ? "access_state_missing"
                : !access.fresh(Date.now())
                  ? "access_state_stale"
                  : null,
              // Portal-side outages count only once they outlast a rolling restart.
              isOutage(accessError) && !accessOutage.lasting() ? null : accessError,
              isOutage(lastError) && !configOutage.lasting() && applied ? null : lastError,
            ]
              .filter(Boolean)
              .join("; ")
              .slice(0, 500) || null,
          certificateNotAfter: await certificateExpiry(
            settings.GATEWAY_TLS_PROBE,
            applied?.suffix ?? null,
          ),
          routeErrors,
        }),
        signal: AbortSignal.any([stopping.signal, AbortSignal.timeout(10_000)]),
      });
    } catch {
      /* Reported again next tick. */
    }
  }

  /** Heartbeat: local checks can change what may be served, so the held copies are re-checked. */
  async function tick() {
    await refreshIngress();
    await flushRevokes();
    if (appliedSigned) await apply(appliedSigned, "recheck");
    // Not applied yet (deferred without ingress proof, or refused): try it again.
    if (received && received !== appliedSigned) await apply(received, "recheck");
    await report();
  }

  let stopped = false;
  const stop = () => {
    stopped = true;
    stopping.abort();
    clearInterval(usageTimer);
    server.close();
    auth.close();
    metricsServer?.close();
    server.closeAllConnections();
    auth.closeAllConnections();
  };
  started = true;
  void follow();
  const usageTimer = setInterval(() => void flushUsage(), 60_000);
  usageTimer.unref();
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  while (!stopped) {
    await tick();
    await wait(settings.GATEWAY_POLL_SECONDS * 1000);
  }
  await writer.flush();
}

if (import.meta.main) await runAgent(settingsSchema.parse(process.env));
