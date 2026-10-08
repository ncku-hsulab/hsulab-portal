import type { OpenAPIHono, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { setCookie } from "hono/cookie";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import type { Mailer } from "../lib/mail.ts";
import { isActiveSession, sessionCookieName, sessionDigest } from "../lib/security.ts";

export type Authenticated = {
  user: NonNullable<Awaited<ReturnType<Db["user"]["findUnique"]>>>;
  roles: string[];
  sessionId: string;
  method: string;
  verifiedAt: Date;
  recoveryRequired: boolean;
};

/** What every feature's routes receive from the app. */
export type RouteContext = {
  app: OpenAPIHono;
  db: Db;
  config: Config;
  mailer: Mailer;
  /** The portal's own origin; state-changing requests must come from it. */
  origin: string;
  authenticate: (
    token: string | undefined,
    allowRecovery?: boolean,
  ) => Promise<Authenticated | null>;
  clearSessionCookie: (c: Context) => void;
};

/** An OpenAPI JSON body or response with the given schema. */
export const json = <T extends z.ZodTypeAny>(schema: T, description = "OK") => ({
  content: { "application/json": { schema } },
  description,
});

/** Session lookup and cookie clearing, bound to this deployment's database and origin. */
export function sessionHelpers(db: Db, config: Config, origin: string) {
  async function authenticate(
    token: string | undefined,
    allowRecovery = false,
  ): Promise<Authenticated | null> {
    if (!token) return null;
    const session = await db.session.findUnique({
      where: { tokenHash: sessionDigest(token) },
      include: { user: { include: { roles: { include: { role: true } } } } },
    });
    if (!isActiveSession(session, allowRecovery)) return null;
    const recoveryRequired = session.recoveryOnly || session.user.mfaRecoveryRequired;
    return {
      user: session.user,
      roles: recoveryRequired ? [] : session.user.roles.map((row) => row.role.key),
      sessionId: session.id,
      method: session.authMethod,
      verifiedAt: session.verifiedAt,
      recoveryRequired,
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

  return { authenticate, clearSessionCookie };
}
