import { createHash } from "node:crypto";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { apiRateLimited } from "../features/notifications/catalog.ts";
import { adminRecipients, notify } from "../features/notifications/notify.ts";
import { LIMITS, policyFor, type Caller, type Limit, type Matched } from "../lib/api-policy.ts";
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

/** The one shape of a 429: `{ error: "rate_limited", retryAfter }` and `Retry-After`. */
export function tooManyRequests(c: Context, retryAfter: number) {
  const seconds = Math.max(1, Math.ceil(retryAfter));
  c.header("Retry-After", String(seconds));
  return c.json({ error: "rate_limited", retryAfter: seconds }, 429);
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
      ? { kind: "token", credential: bearer }
      : { kind: "session", credential: credentialKey(bearer) };
  const cookie = getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN));
  return cookie ? { kind: "session", credential: credentialKey(cookie) } : { kind: "anonymous" };
}

const isRead = (method: string) => method === "GET" || method === "HEAD" || method === "OPTIONS";

/**
 * Abuse protection and API-token rules for /api/v1, from the policy table (lib/api-policy.ts):
 *
 * 1. every address: a generous budget per source, in memory;
 * 2. per caller: reads in memory (per replica), writes in PostgreSQL (shared);
 * 3. API tokens: only operations that list a scope, and only with that scope;
 * 4. the operation's own policy limits and concurrency;
 * 5. every 429 carries Retry-After; callers limited again and again are audited, then
 *    administrators are told.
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
  const memory = memoryLimiter();
  const signals = memoryLimiter(10_000);
  const running = new Map<string, number>();

  /**
   * One hit. If the shared store cannot count (the database is down), the request goes on:
   * whatever it does next needs the database too and fails there, with the right answer.
   */
  const count = async (rule: Limit, subject: string): Promise<Hit> =>
    rule.memory
      ? memory(rule, subject)
      : takeHit(db, rule, subject).catch(() => ({ count: 0, limited: false, retryAfter: 1 }));

  async function limitedFor(c: Context, rules: Limit[], subject: string) {
    for (const rule of rules) {
      const hit = await count(rule, subject);
      if (hit.limited) return hit.retryAfter;
    }
    return null;
  }

  /** The subject an operation limit counts by, or null to skip it (the handler will refuse). */
  async function subjectOf(
    c: Context,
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

  /** A caller limited again and again: one audit event per window, then administrators. */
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
        recipients: await adminRecipients(db),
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
    const policy = matched?.policy;
    if (
      policy?.callers.length &&
      policy.callers.every((caller) => SERVICE_CALLERS.includes(caller))
    )
      return next();

    const source = sourceOf(c, config) || "unknown";
    const caller = callerOf(c, config);
    const read = isRead(method);
    const respond = async (retryAfter: number) => {
      await signalLimited(c, caller, source, path).catch(() => undefined);
      return tooManyRequests(c, retryAfter);
    };

    // 1. Per address, whoever is calling.
    const perSource = memory(LIMITS.sourceAll, source);
    if (perSource.limited) return respond(perSource.retryAfter);

    // 2. API tokens: valid, and allowed here.
    let tokenId: string | null = null;
    let tokenUser: string | null = null;
    if (caller.kind === "token") {
      // Decided before any lookup: an operation that never takes tokens costs nothing to refuse.
      if (!policy?.scope || !policy.callers.includes("api_token"))
        return c.json({ error: "api_token_not_allowed" }, 403);
      const grant = await apiTokenOf(c, db, config);
      if (!grant) throw new InvalidBearerToken();
      tokenId = grant.id;
      tokenUser = grant.userId;
      if (!grant.scopes.includes(policy.scope)) {
        c.header("WWW-Authenticate", `Bearer error="insufficient_scope", scope="${policy.scope}"`);
        return c.json({ error: "insufficient_scope", scope: policy.scope }, 403);
      }
    }

    // 3. Per caller.
    const tier =
      caller.kind === "token"
        ? read
          ? LIMITS.tokenRead
          : LIMITS.tokenWrite
        : caller.kind === "session"
          ? read
            ? LIMITS.sessionRead
            : LIMITS.sessionWrite
          : read
            ? LIMITS.anonymousRead
            : LIMITS.anonymousWrite;
    const tierSubject =
      caller.kind === "token"
        ? (tokenId as string)
        : caller.kind === "session"
          ? caller.credential
          : source;
    const tierHit = await count(tier, tierSubject);
    if (tierHit.limited) return respond(tierHit.retryAfter);

    // 4. The operation's own limits and concurrency.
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
    for (const name of policy?.limits ?? []) {
      const rule = LIMITS[name];
      if (rule.enforce !== "policy") continue;
      const subject = await subjectOf(c, rule, matched as Matched, who);
      if (subject === null) continue;
      const retryAfter = await limitedFor(c, [rule], subject);
      if (retryAfter !== null) return respond(retryAfter);
    }
    let slot: string | null = null;
    if (policy?.concurrency && matched) {
      slot = `${matched.key}:${tokenId ?? (caller.kind === "session" ? caller.credential : source)}`;
      const busy = running.get(slot) ?? 0;
      if (busy >= policy.concurrency) {
        slot = null;
        return respond(1);
      }
      running.set(slot, busy + 1);
    }

    try {
      await next();
    } finally {
      if (slot) {
        const left = (running.get(slot) ?? 1) - 1;
        if (left > 0) running.set(slot, left);
        else running.delete(slot);
      }
    }

    // 5. Every 429 the same, and counted.
    if (c.res.status === 429) {
      c.res = await uniform429(c.res);
      await signalLimited(c, caller, source, path).catch(() => undefined);
    }
    // What a script changed with an API token, beside the feature's own audit.
    if (tokenId && !read && c.res.status < 400 && matched)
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
