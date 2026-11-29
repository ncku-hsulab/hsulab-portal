import { createHash } from "node:crypto";
import { z } from "zod";
import { matchPath, membersAdmitted, requirementFor, type PolicyTable } from "./access-policy.ts";
import { canonicalJson, IDENTITY_HEADERS } from "./gateway-config.ts";
import {
  IDENTITY_HEADER,
  plainIdentityHeaders,
  type IdentitySigner,
  type IdentitySubject,
} from "./gateway-identity.ts";

/**
 * Who may use the routed apps, as the gateway agent holds it in memory. Portal builds and signs
 * it whenever something it depends on changes; the agent answers every request from it, so a
 * request never reaches Portal or the database. Pure functions only, shared by both sides.
 */

const hash = z.string().regex(/^[0-9a-f]{64}$/);
export const accessStateSchema = z
  .object({
    format: z.literal(1),
    generation: z.number().int().nonnegative(),
    issuedAt: z.iso.datetime(),
    sessions: z.array(
      z.object({ hash, user: z.uuid(), route: z.uuid(), expiresAt: z.number().int() }).strict(),
    ),
    users: z.array(
      z
        .object({
          id: z.uuid(),
          username: z.string(),
          email: z.string(),
          roles: z.array(z.string()),
          // Sent only to agents that sign identities (`identity=1`); older agents never see them.
          name: z.string().max(200).optional(),
          picture: z
            .url({ protocol: /^https$/ })
            .max(2048)
            .optional(),
        })
        .strict(),
    ),
    tokens: z.array(
      z
        .object({
          id: z.uuid(),
          hash,
          owner: z.uuid().nullable(),
          routes: z.array(z.uuid()),
          rateLimit: z.number().int().positive().nullable(),
          expiresAt: z.number().int().nullable(),
        })
        .strict(),
    ),
    /** Roles allowed on each route; null lets any active account in. */
    routes: z.array(z.object({ id: z.uuid(), roles: z.array(z.string()).nullable() }).strict()),
    /** The identity signing key, sealed for this agent (see gateway-identity.ts). */
    identityKey: z
      .object({ kid: z.string().regex(/^[A-Za-z0-9_-]{43}$/), sealed: z.string().max(1024) })
      .strict()
      .optional(),
  })
  .strict();
export type AccessState = z.infer<typeof accessStateSchema>;
export type AccessUser = AccessState["users"][number];
export const ACCESS_STATE_MAX_AGE_MS = 300_000;

export const digestHex = (value: string) => createHash("sha256").update(value).digest("hex");

/**
 * What identifies a snapshot's content: the canonical body without `issuedAt`. Every Portal
 * replica builds the same content for a generation, so equal digests mean equal state.
 */
export function accessDigest(state: { issuedAt?: unknown } & Record<string, unknown>): string {
  const { issuedAt: _issuedAt, ...content } = state;
  return digestHex(canonicalJson(content));
}

/** Access tokens carry this prefix, so a Bearer value meant for the app itself is left alone. */
export const TOKEN_PREFIX = "hsl_";

export function cookieNames(secure: boolean) {
  return secure
    ? { session: "__Host-hsulab_gw", state: "__Host-hsulab_gw_state" }
    : { session: "hsulab_gw_dev", state: "hsulab_gw_state_dev" };
}
/** Gateway cookies, current and retired, that an app must never receive. */
const GATEWAY_COOKIES = new Set([
  "__Host-hsulab_gw",
  "__Host-hsulab_gw_state",
  "hsulab_gw_dev",
  "hsulab_gw_state_dev",
  "__Host-hsulab_gateway",
  "__Host-hsulab_gateway_state",
  "hsulab_gateway_dev",
  "hsulab_gateway_state_dev",
]);

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? "").split(";")) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}
/** The Cookie header without gateway cookies; the app's own cookies pass unchanged. */
export function appCookies(header: string | undefined): string | undefined {
  const kept = (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part && !GATEWAY_COOKIES.has(part.slice(0, part.indexOf("=")).trim()));
  return kept.length ? kept.join("; ") : undefined;
}

/** Indexed for lookups; rebuilt whenever an accepted signed state arrives. */
export class AccessIndex {
  readonly generation: number;
  readonly issuedAt: number;
  /** Of the signed snapshot; sessions added here afterwards do not change it. */
  readonly digest: string;
  readonly sessions: Map<string, AccessState["sessions"][number]>;
  readonly users: Map<string, AccessUser>;
  readonly tokens: Map<string, AccessState["tokens"][number]>;
  readonly routes: Map<string, string[] | null>;
  constructor(state: AccessState) {
    this.generation = state.generation;
    this.issuedAt = Date.parse(state.issuedAt);
    this.digest = accessDigest(state);
    this.sessions = new Map(state.sessions.map((row) => [row.hash, row]));
    this.users = new Map(state.users.map((row) => [row.id, row]));
    this.tokens = new Map(state.tokens.map((row) => [row.hash, row]));
    this.routes = new Map(state.routes.map((row) => [row.id, row.roles]));
  }
  fresh(now: number): boolean {
    const age = now - this.issuedAt;
    return age >= 0 && age < ACCESS_STATE_MAX_AGE_MS;
  }
  /** A session created by the agent's own sign-in, usable before the next state arrives. */
  addSession(row: AccessState["sessions"][number], user: AccessUser) {
    this.sessions.set(row.hash, row);
    this.users.set(user.id, user);
  }
  allowed(routeId: string, user: AccessUser | undefined): boolean {
    if (!user || !this.routes.has(routeId)) return false;
    const roles = this.routes.get(routeId);
    return roles === null || user.roles.some((role) => roles!.includes(role));
  }
}

/** Requests per minute per token, counted in memory. */
export class TokenLimiter {
  private windows = new Map<string, { start: number; count: number }>();
  /** Seconds to wait, or 0 when the request may go ahead. */
  take(id: string, limit: number | null, now: number): number {
    if (limit === null) return 0;
    const window = this.windows.get(id);
    if (!window || now - window.start >= 60_000) {
      this.windows.set(id, { start: now, count: 1 });
      return 0;
    }
    if (window.count >= limit) return Math.ceil((window.start + 60_000 - now) / 1000);
    window.count += 1;
    return 0;
  }
}

export type CheckRequest = {
  routeId: string;
  /** The routing hash Traefik's router for this route was rendered with (`r=`). */
  routingHash: string | null;
  method: string;
  proto: string;
  host: string;
  uri: string;
  accept: string;
  headers: (name: string) => string | undefined;
};
export type CheckResult = {
  status: number;
  headers: Record<string, string>;
  body?: string;
  /** A token that was used, for the usage report. */
  tokenId?: string;
};

const json = (status: number, error: string, headers: Record<string, string> = {}) => ({
  status,
  headers: { "content-type": "application/json", "cache-control": "no-store", ...headers },
  body: JSON.stringify({ error }),
});

/** Served for a route that is switched off, in place of the app. */
export const MAINTENANCE_PAGE = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>服務暫停中</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f5f0;color:#191c18"><main style="max-width:28rem;padding:2rem;text-align:center"><h1 style="font-size:1.4rem">這個服務目前暫停中</h1><p style="color:#5b6157">管理員暫時停用了這個入口，請稍後再試或聯絡實驗室管理員。</p></main></body></html>`;

/**
 * The access decision for one request. On success the returned headers replace the request's
 * Cookie, Authorization, custom token header and identity headers (Traefik's
 * authResponseHeaders), so the app receives its own cookies and the gateway's identity only.
 */
export function checkAccess(
  policy: PolicyTable | null,
  index: AccessIndex | null,
  limiter: TokenLimiter,
  request: CheckRequest,
  options: {
    portalOrigin: string;
    now: number;
    newState: () => string;
    /** Signs `X-HsuLab-Identity`; without one only the plain headers are passed. */
    identity?: IdentitySigner | null;
  },
): CheckResult {
  if (!policy) return json(503, "gateway_starting", { "retry-after": "5" });
  const entry = policy.routes.get(request.routeId);
  if (!entry || entry.route.host !== request.host) return json(404, "route_not_found");
  const { route, matcher } = entry;
  // Routed by a router made for other routing than this policy (Traefik's file is catching up,
  // or could not be written): its upstream or allowlist may not be the one this policy is for.
  if (request.routingHash !== entry.routingHash)
    return json(503, "route_updating", { "retry-after": "1" });
  // Signed by Portal, but this agent cannot serve it (for example WAN is off here).
  if (policy.quarantined.has(route.id))
    return json(503, "route_unavailable_here", { "retry-after": "30" });
  if (!route.enabled)
    return {
      status: 503,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "retry-after": "300",
      },
      body: MAINTENANCE_PAGE,
    };
  const path = matchPath(request.uri);
  if (path === null) return json(400, "ambiguous_path");
  const need = requirementFor(matcher, path, request.method);
  const mode = need.requirement;
  // Rules that must all hold at once and admit no credential together.
  if (mode === "DENY") return json(403, "forbidden");

  const cookieHeader = request.headers("cookie");
  const authorization = request.headers("authorization");
  const passed: Record<string, string> = {};
  const cookies = appCookies(cookieHeader);
  if (cookies) passed.cookie = cookies;
  /** Headers for an allowed request: none of a visitor's own identity headers survive. */
  const identity = (credential?: string, subject?: IdentitySubject) => {
    const headers = { ...passed };
    const user = subject?.kind === "session" ? subject.user : subject?.owner;
    if (user) Object.assign(headers, plainIdentityHeaders(user));
    if (subject?.kind === "token") headers["x-hsulab-token-id"] = subject.tokenId;
    if (credential && subject && options.identity)
      headers[IDENTITY_HEADER] = options.identity.assertion(
        credential,
        route.host,
        subject,
        options.now,
      );
    return headers;
  };
  if (mode === "PUBLIC") {
    if (authorization && !authorization.startsWith(`Bearer ${TOKEN_PREFIX}`))
      passed.authorization = authorization;
    return { status: 200, headers: identity() };
  }
  if (!index) return json(503, "gateway_starting", { "retry-after": "5" });
  if (!index.fresh(options.now)) return json(503, "access_state_stale", { "retry-after": "5" });

  // Access tokens: only where the rule accepts them, and only values that look like ours.
  const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7).trim() : undefined;
  const presented = route.tokenHeader ? request.headers(route.tokenHeader.toLowerCase()) : bearer;
  const token = presented?.startsWith(TOKEN_PREFIX) ? presented : undefined;
  if (authorization && !(token && !route.tokenHeader)) passed.authorization = authorization;
  if (token && (mode === "TOKEN" || mode === "SIGN_IN_OR_TOKEN")) {
    const record = index.tokens.get(digestHex(token));
    const owner = record?.owner ? index.users.get(record.owner) : undefined;
    const valid =
      record &&
      (record.expiresAt === null || record.expiresAt > options.now) &&
      record.routes.includes(route.id) &&
      (record.owner === null || index.allowed(route.id, owner));
    if (!valid)
      return json(401, "invalid_token", { "www-authenticate": 'Bearer error="invalid_token"' });
    const wait = limiter.take(record.id, record.rateLimit, options.now);
    if (wait) return json(429, "rate_limited", { "retry-after": String(wait) });
    return {
      status: 200,
      headers: identity(`t:${record.id}`, { kind: "token", tokenId: record.id, owner }),
      tokenId: record.id,
    };
  }
  if (mode === "TOKEN")
    return json(401, "token_required", { "www-authenticate": 'Bearer realm="hsulab"' });

  // Browser sign-in.
  const names = cookieNames(request.proto === "https");
  const value = readCookie(cookieHeader, names.session);
  const session = value ? index.sessions.get(digestHex(value)) : undefined;
  const user =
    session && session.route === route.id && session.expiresAt > options.now
      ? index.users.get(session.user)
      : undefined;
  if (session && user && membersAdmitted(route, need) && index.allowed(route.id, user))
    return { status: 200, headers: identity(`s:${session.hash}`, { kind: "session", user }) };
  const page =
    request.method === "GET" &&
    request.accept.includes("text/html") &&
    request.uri.startsWith("/") &&
    !request.uri.startsWith("//");
  if (!page) return json(user ? 403 : 401, user ? "forbidden" : "unauthorized");
  // Portal decides again with current data: it signs in, refreshes this cookie or says no.
  const state = options.newState();
  const authorize = new URL("/api/v1/gateway/authorize", options.portalOrigin);
  authorize.searchParams.set("route", route.id);
  authorize.searchParams.set("returnTo", `${request.proto}://${route.host}${request.uri}`);
  authorize.searchParams.set("state", state);
  const secure = request.proto === "https" ? "; Secure" : "";
  return {
    status: 302,
    headers: {
      location: authorize.href,
      "cache-control": "no-store",
      "set-cookie": `${names.state}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`,
    },
  };
}

export { IDENTITY_HEADERS };
