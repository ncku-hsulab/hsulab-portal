import { createHash } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { apiRateLimited } from "../features/notifications/catalog.ts";
import { itRecipients, notify } from "../features/notifications/notify.ts";
import {
  connectSessionMayCall,
  type ApiScopeName,
  LIMITS,
  policyFor,
  type Caller,
  type Limit,
  type Matched,
  type Policy,
} from "../lib/api-policy.ts";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import { memoryLimiter, takeHit, type Hit } from "../lib/rate-limit.ts";
import { sessionCookieName } from "../lib/security.ts";
import {
  apiTokenOf,
  bearerToken,
  InvalidBearerToken,
  sourceOf,
  type Authenticated,
} from "./context.ts";

/** Callers with their own credentials and budgets: the API guard leaves them alone. */
const SERVICE_CALLERS: readonly Caller[] = [
  "gateway_agent",
  "bridge",
  "webhook",
  "route_token",
  "action_link",
];
/** Retry-After for a 429 a feature answered without one. */
const DEFAULT_RETRY_AFTER = 60;

/** The one shape of a 429: `{ error, retryAfter }` and `Retry-After`. */
export function tooManyRequests<E extends string = "rate_limited">(
  c: Context,
  retryAfter: number,
  error: E = "rate_limited" as E,
) {
  const seconds = Math.max(1, Math.ceil(retryAfter));
  c.header("Retry-After", String(seconds));
  return c.json({ error, retryAfter: seconds }, 429);
}

/**
 * A feature's own 429, made like the guard's: `Retry-After` (60 s when it gave none) and the
 * same seconds as `retryAfter` in the JSON body, keeping the feature's error code.
 */
export async function uniform429(response: Response): Promise<Response> {
  const header = Number(response.headers.get("Retry-After"));
  const seconds = Number.isFinite(header) && header > 0 ? Math.ceil(header) : DEFAULT_RETRY_AFTER;
  const headers = new Headers(response.headers);
  headers.set("Retry-After", String(seconds));
  let body: unknown = null;
  try {
    body = await response.clone().json();
  } catch {
    // Not JSON: keep the body as it is.
    return new Response(response.body, { status: 429, headers });
  }
  const merged =
    body && typeof body === "object" && !Array.isArray(body)
      ? { error: "rate_limited", ...body, retryAfter: seconds }
      : { error: "rate_limited", retryAfter: seconds };
  headers.set("content-type", "application/json");
  headers.delete("content-length");
  return new Response(JSON.stringify(merged), { status: 429, headers });
}

type Caller_ =
  | { kind: "anonymous" }
  | { kind: "session"; credential: string }
  | { kind: "token"; credential: string };

const credentialKey = (value: string) =>
  createHash("sha256").update(value).digest("base64url").slice(0, 32);

function callerOf(c: Context, config: Config): Caller_ {
  const bearer = bearerToken(c);
  if (bearer !== null)
    return bearer.startsWith("hsp_")
      ? { kind: "token", credential: credentialKey(bearer) }
      : { kind: "session", credential: credentialKey(bearer) };
  const cookie = getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN));
  return cookie ? { kind: "session", credential: credentialKey(cookie) } : { kind: "anonymous" };
}

const isRead = (method: string) => method === "GET" || method === "HEAD" || method === "OPTIONS";

/** Whether an operation sends mail, push or inbox notifications (it lists a sending limit). */
const sendsNotices = (policy: Policy | undefined) =>
  (policy?.limits ?? []).some((name) => LIMITS[name].sends === true);

/**
 * API-token rules and abuse protection for /api/v1, from the policy table (lib/api-policy.ts):
 *
 * 1. API tokens and CLI sessions with only the `connect` scope: only operations that allow
 *    that scope (a personal API token needs the operation's own scope);
 * 2. only operations that send mail, push or inbox notifications are rate-limited (in
 *    PostgreSQL, shared by every replica); other operations are not counted here;
 * 3. every 429 carries Retry-After and `retryAfter`; a caller stopped again and again by a
 *    sending limit is audited, then administrators are told.
 *
 * Service callers (gateway agent, Connect bridge, webhooks, route service tokens, notification
 * links) have their own credentials and limits and are not counted here.
 */
export function apiGuard({
  db,
  config,
  authenticateRequest,
}: {
  db: Db;
  config: Config;
  authenticateRequest: (c: Context) => Promise<Authenticated | null>;
}): MiddlewareHandler {
  const signals = memoryLimiter(10_000);

  /**
   * One hit. If the shared store cannot count (the database is down), the request goes on:
   * whatever it does next needs the database too and fails there, with the right answer.
   */
  const count = (rule: Limit, subject: string): Promise<Hit> =>
    takeHit(db, rule, subject).catch(() => ({ count: 0, limited: false, retryAfter: 1 }));

  /** The subject an operation limit counts by, or null to skip it (the handler will refuse). */
  async function subjectOf(
    rule: Limit,
    matched: Matched,
    who: { user: () => Promise<string | null>; token: string | null; source: string },
  ): Promise<string | null> {
    switch (rule.key) {
      case "ip":
        return who.source;
      case "site":
        return "all";
      case "route":
        return matched.params.id ?? null;
      case "token":
        return who.token;
      case "user":
        return who.user();
      default:
        return null;
    }
  }

  /** A caller stopped again and again: one audit event per window, then administrators. */
  async function signalLimited(c: Context, caller: Caller_, source: string, path: string) {
    const subject =
      caller.kind === "anonymous" ? `ip:${source}` : `${caller.kind}:${caller.credential}`;
    const audit = signals(LIMITS.limitedAudit, subject);
    const alertRule = caller.kind === "token" ? LIMITS.limitedAlertToken : LIMITS.limitedAlert;
    const alert = signals(alertRule, subject);
    const auditNow = audit.count === LIMITS.limitedAudit.limit;
    const alertNow = alert.count === alertRule.limit;
    if (!auditNow && !alertNow) return;
    const auth =
      caller.kind === "anonymous" ? null : await authenticateRequest(c).catch(() => null);
    const kind = auth?.apiToken ? "token" : auth ? "user" : "ip";
    const who = auth?.apiToken
      ? `${auth.apiToken.prefix}…（${auth.user.displayName}）`
      : (auth?.user.displayName ?? source);
    if (auditNow)
      await db.auditEvent.create({
        data: {
          actorId: auth?.user.id ?? null,
          action: "api.rate_limited",
          targetType: auth?.apiToken ? "api_token" : "api_client",
          targetId: auth?.apiToken?.id ?? auth?.user.id ?? source,
          outcome: "denied",
          detail: { kind, source, count: audit.count, path: path.slice(0, 200) },
        },
      });
    if (alertNow) {
      const hour = Math.floor(Date.now() / 3_600_000);
      await notify(db, apiRateLimited, {
        recipients: await itRecipients(db),
        subject: { type: "api_client", id: auth?.user.id ?? source },
        data: { who: who.slice(0, 100), kind, count: alert.count },
        dedupeKey: `security.api_rate_limited:${auth?.apiToken?.id ?? auth?.user.id ?? source}:${hour}`,
      });
    }
  }

  return async (c, next) => {
    const method = c.req.method;
    const path = c.req.path;
    const matched = policyFor(method, path);
    // Default deny: every /api/v1 route declares who may call it in lib/api-policy.ts. A route with
    // no declaration is answered as if it did not exist, before any handler or lookup runs.
    if (!matched || matched.policy.callers.length === 0) return c.json({ error: "not_found" }, 404);
    const policy = matched.policy;
    if (policy.callers.every((caller) => SERVICE_CALLERS.includes(caller))) return next();

    const caller = callerOf(c, config);

    // 1. API tokens: valid, and allowed here.
    let tokenId: string | null = null;
    let tokenUser: string | null = null;
    if (caller.kind === "token") {
      // Decided before any lookup: an operation that never takes tokens costs nothing to refuse.
      if (!policy.scope || !policy.callers.includes("api_token"))
        return c.json({ error: "api_token_not_allowed" }, 403);
      const grant = await apiTokenOf(c, db, config);
      if (!grant) throw new InvalidBearerToken();
      tokenId = grant.id;
      tokenUser = grant.userId;
      const granted: readonly ApiScopeName[] = grant.scopes;
      if (!granted.includes(policy.scope)) {
        c.header("WWW-Authenticate", `Bearer error="insufficient_scope", scope="${policy.scope}"`);
        return c.json({ error: "insufficient_scope", scope: policy.scope }, 403);
      }
    }

    // 1b. A CLI session limited to `connect` (route scope, the same rule as an API token's): only
    // the operations that allow it. A bearer that is not valid is left to the handler's own 401.
    if (caller.kind === "session" && bearerToken(c) !== null) {
      const auth = await authenticateRequest(c).catch(() => null);
      if (auth?.cliScope === "CONNECT" && !connectSessionMayCall(policy)) {
        c.header("WWW-Authenticate", `Bearer error="insufficient_scope", scope="full"`);
        return c.json({ error: "insufficient_scope", scope: "full" }, 403);
      }
    }

    // 2. The operation's own limits: only those that send mail or notifications.
    const sends = sendsNotices(policy);
    const source = sourceOf(c, config) || "unknown";
    let userId: Promise<string | null> | null = null;
    const who = {
      source,
      token: tokenId,
      user: () =>
        (userId ??= tokenUser
          ? Promise.resolve(tokenUser)
          : authenticateRequest(c)
              .then((auth) => auth?.user.id ?? null)
              .catch(() => null)),
    };
    for (const name of policy.limits ?? []) {
      const rule = LIMITS[name];
      if (rule.enforce !== "policy") continue;
      const subject = await subjectOf(rule, matched, who);
      if (subject === null) continue;
      const hit = await count(rule, subject);
      if (hit.limited) {
        if (sends) await signalLimited(c, caller, source, path).catch(() => undefined);
        return tooManyRequests(c, hit.retryAfter);
      }
    }

    await next();

    // 3. Every 429 the same; repeated ones on sending operations are counted.
    if (c.res.status === 429) {
      c.res = await uniform429(c.res);
      if (sends) await signalLimited(c, caller, source, path).catch(() => undefined);
    }
    // What a script changed with an API token, beside the feature's own audit.
    if (tokenId && !isRead(method) && c.res.status < 400)
      await db.auditEvent
        .create({
          data: {
            actorId: tokenUser,
            action: "api_token.request",
            targetType: "api_token",
            targetId: tokenId,
            outcome: "success",
            detail: { operation: matched.key, status: c.res.status },
          },
        })
        .catch(() => undefined);
  };
}
