import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { LIMITS } from "../../lib/api-policy.ts";
import { SignJWT } from "jose";
import { errorSchema } from "../../http/contracts.ts";
import { json, type Authenticated, type RouteContext } from "../../http/context.ts";
import { overLimit } from "../../lib/rate-limit.ts";
import { hasAdminRole } from "../../lib/security.ts";
import type { BridgeDeps } from "./context.ts";
import type { ConnectKeys } from "./keys.ts";

/**
 * P6: short-lived ES256 access tokens for the HsuLab Connect API, signed with Portal's own
 * TOKEN key (not the gateway's). The dashboard exchanges its Portal session for one (a
 * same-origin POST: the API's origin check is the CSRF protection); the CLI presents its
 * Portal API access token, which it keeps fresh with its existing OAuth refresh. Only the
 * fixed Connect audience may be asked for. P7 publishes the keys.
 */

export const CONNECT_TOKEN_PATH = "/api/v1/me/connect-token";
export const CONNECT_KEYS_PATH = "/.well-known/connect-token-keys.json";
export const CONNECT_TOKEN_SECONDS = 300;

export type ConnectClaims = {
  iss: string;
  aud: string;
  sub: string;
  username: string;
  roles: string[];
  admin: boolean;
  sid: string;
  /**
   * Unix seconds of the session's last real verification: `Session.verifiedAt`, the value the
   * ten-minute recent-verification rule reads. A browser session moves it on sign-in and on
   * 確認是你本人 (any one method: a Passkey, an email code, the authenticator or a recovery code;
   * REQUIREMENTS §3.3); a CLI session carries the
   * verification time of the browser sign-in that approved it and never moves. Token reissue
   * and OAuth refresh leave it as is.
   */
  auth_time: number;
  /**
   * The factor that verified the session at `auth_time` (RFC 8176 style, one Portal name): passkey,
   * totp, oauth_2fa (GitHub/Discord with two-factor on), oauth, email, recovery, device (approved on
   * another signed-in device) or automation_key. A CLI session carries its approving browser's.
   * Connect reads it for its own high-risk gate (2026-12-09 strong session).
   */
  amr: string[];
  iat: number;
  exp: number;
};

/** The claims, exactly the ones Connect accepts (it rejects unknown members). */
export function connectClaims(
  auth: Pick<Authenticated, "user" | "roles" | "sessionId" | "verifiedAt" | "factor">,
  issuer: string,
  audience: string,
  now = new Date(),
): ConnectClaims {
  const iat = Math.floor(now.getTime() / 1000);
  return {
    iss: issuer,
    aud: audience,
    sub: auth.user.id,
    username: auth.user.username,
    roles: [...auth.roles].sort(),
    admin: hasAdminRole({ roles: auth.roles }),
    sid: auth.sessionId,
    auth_time: Math.floor(auth.verifiedAt.getTime() / 1000),
    amr: [(auth.factor ?? "EMAIL").toLowerCase()],
    iat,
    exp: iat + CONNECT_TOKEN_SECONDS,
  };
}

export async function signConnectToken(
  keys: ConnectKeys,
  claims: ConnectClaims,
  now = new Date(),
): Promise<string> {
  const { kid, key } = await keys.signingKey("TOKEN", now);
  return new SignJWT({ ...claims }).setProtectedHeader({ alg: "ES256", kid, typ: "JWT" }).sign(key);
}

const tokenRequestSchema = z
  .object({ resource: z.url().max(200) })
  .strict()
  .openapi("ConnectTokenRequest");
const tokenSchema = z
  .object({
    access_token: z.string(),
    token_type: z.literal("Bearer"),
    expires_in: z.number().int(),
    expires_at: z.iso.datetime(),
    resource: z.string(),
  })
  .openapi("ConnectToken");

export function registerConnectTokenRoutes(context: RouteContext, deps: BridgeDeps): void {
  const { app, config, authenticateRequest } = context;
  const issuer = new URL(config.PUBLIC_ORIGIN).origin;
  // The fixed allowlist: Connect only.
  const resources = new Set([config.CONNECT_AUDIENCE]);
  // Scripts and the CLI may ask often; the limit only stops a runaway loop.
  const perSession = LIMITS.connectToken;

  app.openapi(
    createRoute({
      method: "post",
      path: CONNECT_TOKEN_PATH,
      tags: ["connect-bridge"],
      description:
        "P6. A 5-minute ES256 access token for HsuLab Connect (`aud` = the requested resource, which must be the Connect origin). Signed-in, fully verified, active accounts only: the browser session (same-origin POST) or the CLI's Portal API access token. Claims: iss, aud, sub, username, roles, admin, sid, auth_time, amr, iat, exp.",
      request: { body: json(tokenRequestSchema) },
      responses: {
        200: json(tokenSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        429: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      c.header("Cache-Control", "no-store");
      c.header("Pragma", "no-cache");
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      // Browser sessions and CLI sessions only; the route's callers already exclude personal API
      // tokens, and this keeps the rule even if that table changes.
      if (auth.via === "api_token") return c.json({ error: "forbidden" }, 403);
      // Disabled, pending or MFA-restricted accounts never get one (recovery sessions included).
      if (auth.recoveryRequired || auth.user.status !== "ACTIVE" || auth.user.mfaRecoveryRequired)
        return c.json({ error: "forbidden" }, 403);
      const { resource } = c.req.valid("json");
      if (!resources.has(resource)) return c.json({ error: "invalid_target" }, 400);
      if (!deps.keys) return c.json({ error: "connect_bridge_not_configured" }, 503);
      if (await overLimit(context.db, perSession, auth.sessionId))
        return c.json({ error: "rate_limited" }, 429);
      const claims = connectClaims(auth, issuer, resource);
      const token = await signConnectToken(deps.keys, claims);
      return c.json(
        {
          access_token: token,
          token_type: "Bearer" as const,
          expires_in: CONNECT_TOKEN_SECONDS,
          expires_at: new Date(claims.exp * 1000).toISOString(),
          resource,
        },
        200,
      );
    },
  );
}

/** P7, outside `/api/v1`: the public keys for P6 tokens. */
export function registerConnectKeySet(app: OpenAPIHono, deps: BridgeDeps): void {
  app.get(CONNECT_KEYS_PATH, async (c) => {
    if (!deps.keys) return c.json({ error: "connect_bridge_not_configured" }, 503);
    const keys = await deps.keys.published("TOKEN");
    c.header("Cache-Control", "public, max-age=3600");
    c.header("Access-Control-Allow-Origin", "*");
    c.header("Cross-Origin-Resource-Policy", "cross-origin");
    c.header("Content-Type", "application/jwk-set+json");
    return c.body(JSON.stringify(keys), 200);
  });
}
