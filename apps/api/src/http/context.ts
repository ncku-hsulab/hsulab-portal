import type { OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie, setCookie } from "hono/cookie";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import type { Mailer } from "../lib/mail.ts";
import type { AccessTokenResolver } from "../features/cli-access/tokens.ts";
import {
  isActiveSession,
  isRecentSignIn,
  sessionCookieName,
  sessionDigest,
} from "../lib/security.ts";

export type Authenticated = {
  user: NonNullable<Awaited<ReturnType<Db["user"]["findUnique"]>>>;
  roles: string[];
  sessionId: string;
  method: string;
  verifiedAt: Date;
  recoveryRequired: boolean;
  /** An automation test account (signs in only with its key; see features/automation). */
  automation: boolean;
  /** How the request proved the session: the browser cookie, or a CLI access token. */
  via: "cookie" | "bearer";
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
  return isRecentSignIn(auth.verifiedAt);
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
};

/** An OpenAPI JSON body or response with the given schema. */
export const json = <T extends z.ZodTypeAny>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});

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
      include: { user: { include: { roles: { include: { role: true } } } } },
    });
    if (!isActiveSession(session, allowRecovery)) return null;
    // An automation test account exists only as its key's CLI session: never a browser cookie,
    // and never a session some other sign-in method created.
    if (
      session.user.kind === "AUTOMATION" &&
      (via !== "bearer" || session.authMethod !== "AUTOMATION_KEY")
    )
      return null;
    const recoveryRequired = session.recoveryOnly || session.user.mfaRecoveryRequired;
    return {
      user: session.user,
      roles: recoveryRequired ? [] : session.user.roles.map((row) => row.role.key),
      sessionId: session.id,
      method: session.authMethod,
      verifiedAt: session.verifiedAt,
      recoveryRequired,
      automation: session.user.kind === "AUTOMATION",
      via,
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
    const grant = bearer && accessTokens ? await accessTokens(bearer) : null;
    // CLI sessions are never recovery sessions; the person must be fully signed in.
    const auth = grant ? await load({ id: grant.sessionId }, false, "bearer") : null;
    if (!auth || auth.user.id !== grant?.userId) throw new InvalidBearerToken();
    return auth;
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
