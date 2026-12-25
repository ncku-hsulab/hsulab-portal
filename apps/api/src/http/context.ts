import type { SignInProtection } from "../features/sign-in-protection/protection.ts";
import type { OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import type { SignInFactor } from "../generated/prisma/client.ts";
import type { Mailer } from "../lib/mail.ts";
import type { AccessTokenResolver } from "../features/cli-access/tokens.ts";
import {
  isApiTokenValue,
  resolveApiToken,
  type ApiTokenGrant,
} from "../features/api-tokens/tokens.ts";
import type { ApiScopeName } from "../lib/api-policy.ts";
import { clientInfo } from "../lib/device.ts";
import { sourceKey } from "../lib/rate-limit.ts";
import {
  effectiveRoles,
  isStrongFactor,
  STRONG_FACTORS,
  isActiveSession,
  isRecentSignIn,
  sessionCookieName,
  sessionDigest,
} from "../lib/security.ts";

/** How often a CLI session's `lastUsedAt` is written: at most once a minute. */
const CLI_LAST_USED_WRITE_MS = 60_000;

/**
 * Records a bearer request on a CLI session, at most once a minute. Best effort: a failed write
 * must not fail the request.
 */
function touchCliSession(db: Db, id: string, lastUsedAt: Date | null) {
  const now = new Date();
  if (lastUsedAt && now.getTime() - lastUsedAt.getTime() < CLI_LAST_USED_WRITE_MS) return;
  void db.cliSession
    .updateMany({
      where: {
        id,
        OR: [
          { lastUsedAt: null },
          { lastUsedAt: { lt: new Date(now.getTime() - CLI_LAST_USED_WRITE_MS) } },
        ],
      },
      data: { lastUsedAt: now },
    })
    .catch(() => undefined);
}

export type Authenticated = {
  user: NonNullable<Awaited<ReturnType<Db["user"]["findUnique"]>>>;
  roles: string[];
  sessionId: string;
  method: string;
  verifiedAt: Date;
  /**
   * The factor that verified the session: a browser session's own, a CLI session's approving browser's
   * (absent for API-token requests).
   */
  factor?: SignInFactor | null;
  /**
   * Cookie sessions verified only by email: whether the account has a strong factor it could use
   * instead (Passkey, TOTP, or an OAuth account with two-factor on). Computed only for a recent
   * email sign-in, where the answer decides a high-risk step-up.
   */
  strongFactorAvailable?: boolean | undefined;
  recoveryRequired: boolean;
  /**
   * The account holds the admin role but this session was not verified by a strong factor: `roles`
   * leaves admin out until the person verifies with a Passkey, an authenticator app or a GitHub/Discord
   * account with two-factor on (strong session, 2026-12-09). The dashboard shows the step-up.
   */
  adminStepUp?: boolean;
  /** An automation test account (signs in only with its key; see features/automation). */
  automation: boolean;
  /**
   * How the request proved who it is: the browser cookie, a CLI access token ("bearer"), or a
   * personal API token ("api_token": never an administrator, never recently verified).
   */
  via: "cookie" | "bearer" | "api_token";
  /** For `via: "api_token"`: which token and what it may do. */
  apiToken?: { id: string; prefix: string; scopes: ApiScopeName[] };
  /**
   * For `via: "bearer"`: the CLI session's scope. FULL is `hsulab login`; CONNECT may only reach the
   * operations that allow the `connect` scope (api-guard). Null for browser and API-token requests.
   */
  cliScope?: "FULL" | "CONNECT" | null;
};

/** Thrown for an `Authorization: Bearer` value that is not a valid Portal API token. */
export class InvalidBearerToken extends Error {}

/** The bearer value, when the request carries `Authorization: Bearer …`. */
export function bearerToken(c: Context): string | null {
  const header = c.req.header("authorization");
  if (!header || !/^Bearer(?:\s|$)/i.test(header)) return null;
  return header.slice(6).trim();
}

/**
 * The five-minute recent-verification rule, for browser and CLI sessions alike. A CLI session
 * carries the verification time of the browser sign-in that approved it, so it is recent only
 * right after a fresh (re-)verification approved with `max_age=0`.
 */
export function isRecentlyVerified(
  auth: Pick<Authenticated, "verifiedAt" | "via"> & { automation?: boolean },
): boolean {
  // A key sign-in is never a person's step-up: an automation test account cannot do what needs
  // 確認是你本人 in Portal, even as an administrator. (Connect's auth_time gate is separate.)
  if (auth.automation) return false;
  // Neither is a script's API token.
  if (auth.via === "api_token") return false;
  return isRecentSignIn(auth.verifiedAt);
}

export { isStrongFactor, STRONG_FACTORS } from "../lib/security.ts";

export type HighRiskRefusal =
  | "cookie_session_required"
  | "recent_login_required"
  | "strong_factor_required";

/** A person's browser session, verified within the sign-in window by any method. */
function recentCookieRefusal(
  auth: Pick<Authenticated, "verifiedAt" | "via" | "automation">,
): HighRiskRefusal | null {
  if (auth.automation || auth.via !== "cookie") return "cookie_session_required";
  return isRecentSignIn(auth.verifiedAt) ? null : "recent_login_required";
}

/**
 * Why a high-risk action is refused, or null when it may proceed. It needs a cookie session verified
 * within the sign-in window by a strong factor. Email alone is accepted for an ordinary high-risk
 * action only when the account has no strong factor to use; an admin-level action (granting or
 * removing administrators, resetting MFA, disabling or deleting accounts) always needs a strong
 * factor, so the person is asked to set one up first.
 */
export function highRiskRefusal(
  auth: Pick<
    Authenticated,
    "verifiedAt" | "via" | "automation" | "factor" | "strongFactorAvailable"
  >,
  level: "general" | "admin",
): HighRiskRefusal | null {
  const refusal = recentCookieRefusal(auth);
  if (refusal) return refusal;
  if (auth.factor && STRONG_FACTORS.has(auth.factor)) return null;
  if (level === "admin") return "strong_factor_required";
  // The session's own weak method is the strongest it has: accepted only when the account has no strong factor.
  if (auth.factor === "EMAIL" || auth.factor === "OAUTH")
    return auth.strongFactorAvailable ? "strong_factor_required" : null;
  return "recent_login_required";
}

/**
 * Setting up a Passkey or an authenticator app from a recovery sign-in (a recovery code, or an account
 * whose MFA an administrator reset): the only thing such a session may do is set up its replacement.
 * Every other session keeps the general high-risk rule, including the case where the account has no
 * factor of that kind yet (a new factor is still a high-risk change for an ordinary session).
 */
export function factorSetupRefusal(
  auth: Pick<
    Authenticated,
    "verifiedAt" | "via" | "automation" | "factor" | "strongFactorAvailable" | "recoveryRequired"
  >,
): HighRiskRefusal | null {
  const recovery = auth.factor === "RECOVERY" || auth.recoveryRequired;
  return recovery ? recentCookieRefusal(auth) : highRiskRefusal(auth, "general");
}

/**
 * Adding a Passkey (owner decisions 2026-12-25). An account without an authenticator may add one after any
 * sign-in within the window, email included, also when it already has a Passkey: a person whose other
 * Passkey is out of reach can always add one. An account that turned two-factor on is protected by it here
 * too: a Passkey, the authenticator, a two-factor GitHub/Discord account or a recovery code comes first.
 */
export async function addPasskeyRefusal(
  auth: Parameters<typeof factorSetupRefusal>[0],
  twoFactorOn: () => Promise<boolean>,
): Promise<HighRiskRefusal | null> {
  return (await twoFactorOn()) ? factorSetupRefusal(auth) : recentCookieRefusal(auth);
}

/** What every feature's routes receive from the app. */
export type RouteContext = {
  app: OpenAPIHono;
  db: Db;
  config: Config;
  mailer: Mailer;
  /** The portal's own origin; state-changing requests must come from it. */
  origin: string;
  /**
   * The request's signed-in person: from `Authorization: Bearer` alone when that header is
   * present (cookies ignored; an invalid token throws InvalidBearerToken → 401 invalid_token),
   * otherwise from the session cookie.
   */
  authenticateRequest: (c: Context, allowRecovery?: boolean) => Promise<Authenticated | null>;
  clearSessionCookie: (c: Context) => void;
  /** Sign-in protection: trusted networks, per-address blocks, Turnstile. */
  protection: SignInProtection;
};

/** An OpenAPI JSON body or response with the given schema. */
export const json = <T extends z.ZodTypeAny>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});

/** The visitor's limiter key (an IPv4 address or an IPv6 /64). */
export function sourceOf(c: Context, config: Pick<Config, "TRUST_PROXY" | "TRUSTED_PROXY_IPS">) {
  return sourceKey(clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress);
}

const apiTokenGrants = new WeakMap<Request, Promise<ApiTokenGrant | null>>();
/**
 * The request's API token, looked up once per request (the API guard and the route handler
 * both ask). Null when the Bearer value is not an API token or not a valid one.
 */
export function apiTokenOf(c: Context, db: Db, config: Config): Promise<ApiTokenGrant | null> {
  const bearer = bearerToken(c);
  if (!bearer || !isApiTokenValue(bearer)) return Promise.resolve(null);
  let grant = apiTokenGrants.get(c.req.raw);
  if (!grant) {
    grant = resolveApiToken(db, bearer, sourceOf(c, config));
    apiTokenGrants.set(c.req.raw, grant);
  }
  return grant;
}

/** Session lookup and cookie clearing, bound to this deployment's database and origin. */
export function sessionHelpers(
  db: Db,
  config: Config,
  origin: string,
  accessTokens?: AccessTokenResolver,
) {
  type SessionWhere = { tokenHash: string } | { id: string };
  async function load(
    where: SessionWhere,
    allowRecovery: boolean,
    via: Authenticated["via"],
  ): Promise<Authenticated | null> {
    const session = await db.session.findUnique({
      where,
      include: {
        user: { include: { roles: { include: { role: true } } } },
        cliSession: { select: { id: true, scope: true, lastUsedAt: true } },
      },
    });
    if (!isActiveSession(session, allowRecovery)) return null;
    // Only a recent email sign-in needs to know whether a strong factor exists (see highRiskRefusal).
    let strongFactorAvailable: boolean | undefined;
    // A weak sign-in (email code, or GitHub/Discord without two-factor) is accepted for a general high-risk
    // step only when the account has no strong factor, so the first-run Passkey setup works.
    if (
      via === "cookie" &&
      (session.factor === "EMAIL" || session.factor === "OAUTH") &&
      isRecentSignIn(session.verifiedAt)
    ) {
      const [passkeys, totp, identities] = await Promise.all([
        db.passkeyCredential.count({ where: { userId: session.userId } }),
        db.totpCredential.findUnique({
          where: { userId: session.userId },
          select: { confirmedAt: true },
        }),
        db.externalIdentity.count({ where: { userId: session.userId, twoFactor: true } }),
      ]);
      strongFactorAvailable = passkeys > 0 || Boolean(totp?.confirmedAt) || identities > 0;
    }
    // An automation test account exists only as its key's CLI session: never a browser cookie,
    // and never a session some other sign-in method created.
    if (
      session.user.kind === "AUTOMATION" &&
      (via !== "bearer" || session.authMethod !== "AUTOMATION_KEY")
    )
      return null;
    const recoveryRequired = session.recoveryOnly || session.user.mfaRecoveryRequired;
    const cli = session.cliSession ?? null;
    if (cli && via === "bearer") touchCliSession(db, cli.id, cli.lastUsedAt);
    const held = recoveryRequired
      ? []
      : effectiveRoles(
          session.user,
          session.user.roles.map((row) => row.role.key),
        );
    // Administration needs a strong session: the admin role counts only once a strong factor verified
    // it (a CLI session carries its approving browser's factor).
    const adminStepUp = held.includes("admin") && !isStrongFactor(session.factor);
    return {
      user: session.user,
      roles: adminStepUp ? held.filter((key) => key !== "admin") : held,
      adminStepUp,
      sessionId: session.id,
      method: session.authMethod,
      verifiedAt: session.verifiedAt,
      factor: session.factor,
      strongFactorAvailable,
      recoveryRequired,
      automation: session.user.kind === "AUTOMATION",
      via,
      // A session with no CLI row is a full one: every CLI sign-in before the rows existed.
      cliScope: via === "bearer" ? (cli?.scope ?? "FULL") : null,
    };
  }

  /** Cookie-only lookup (a session token from the browser). */
  async function authenticate(
    token: string | undefined,
    allowRecovery = false,
  ): Promise<Authenticated | null> {
    if (!token) return null;
    return load({ tokenHash: sessionDigest(token) }, allowRecovery, "cookie");
  }

  async function authenticateRequest(
    c: Context,
    allowRecovery = false,
  ): Promise<Authenticated | null> {
    const bearer = bearerToken(c);
    if (bearer === null)
      return authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)), allowRecovery);
    if (isApiTokenValue(bearer)) return apiTokenAuth(c);
    const grant = bearer && accessTokens ? await accessTokens(bearer) : null;
    // CLI sessions are never recovery sessions; the person must be fully signed in.
    const auth = grant ? await load({ id: grant.sessionId }, false, "bearer") : null;
    if (!auth || auth.user.id !== grant?.userId) throw new InvalidBearerToken();
    return auth;
  }

  /** A personal API token acts as its owner, without administrator rights. */
  async function apiTokenAuth(c: Context): Promise<Authenticated> {
    const grant = await apiTokenOf(c, db, config);
    const user = grant
      ? await db.user.findUnique({
          where: { id: grant.userId },
          include: { roles: { include: { role: true } } },
        })
      : null;
    if (
      !grant ||
      !user ||
      user.status !== "ACTIVE" ||
      user.mfaRecoveryRequired ||
      user.kind === "AUTOMATION"
    )
      throw new InvalidBearerToken();
    return {
      user,
      roles: user.roles.map((row) => row.role.key).filter((key) => key !== "admin"),
      sessionId: `api-token:${grant.id}`,
      method: "API_TOKEN",
      // Never a recent verification (see isRecentlyVerified).
      verifiedAt: new Date(0),
      recoveryRequired: false,
      automation: false,
      via: "api_token",
      apiToken: { id: grant.id, prefix: grant.prefix, scopes: grant.scopes },
      cliScope: null,
    };
  }

  function clearSessionCookie(c: Context) {
    setCookie(c, sessionCookieName(config.PUBLIC_ORIGIN), "", {
      path: "/",
      httpOnly: true,
      secure: origin.startsWith("https:"),
      sameSite: "Lax",
      maxAge: 0,
    });
  }

  return { authenticate, authenticateRequest, clearSessionCookie };
}
