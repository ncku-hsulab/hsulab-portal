import type Provider from "oidc-provider";
import type { Adapter, KoaContextWithOIDC } from "oidc-provider";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { isActiveSession } from "../../lib/security.ts";
import { redeemingCliCode } from "./interaction.ts";
import { pendingApproval } from "./session.ts";
import {
  CLI_ACCESS_TOKEN_SECONDS,
  CLI_CLIENT_ID,
  cliResources,
  portalResource,
  websiteResource,
} from "./client.ts";

/** Who a Portal API access token speaks for: the CLI central session it is bound to. */
export type BearerGrant = { sessionId: string; userId: string };
/** Resolves `Authorization: Bearer` values for the Portal API; null for anything not valid. */
export type AccessTokenResolver = (token: string) => Promise<BearerGrant | null>;

type Bindings = Pick<Adapter, "find">;

async function boundSession(db: Db, bindings: Bindings, grantId: string, accountId: string) {
  const binding = await bindings.find(grantId);
  const sessionId = typeof binding?.sessionId === "string" ? binding.sessionId : null;
  if (!sessionId) return null;
  const session = await db.session.findUnique({
    where: { id: sessionId },
    select: {
      id: true,
      userId: true,
      revokedAt: true,
      expiresAt: true,
      recoveryOnly: true,
      user: { select: { status: true, mfaRecoveryRequired: true } },
    },
  });
  return isActiveSession(session) && session.userId === accountId ? session : null;
}

/**
 * Whether a CLI grant may act for `accountId` in oidc-provider (`findAccount`): while it is bound
 * to an active CLI session, or, still pending, only for the code redemption that activates it.
 */
export async function cliGrantUsable(
  ctx: KoaContextWithOIDC,
  db: Db,
  bindings: Bindings,
  grantId: string,
  accountId: string,
): Promise<boolean> {
  const binding = await bindings.find(grantId);
  if (typeof binding?.sessionId === "string")
    return Boolean(await boundSession(db, bindings, grantId, accountId));
  return redeemingCliCode(ctx.oidc) && Boolean(await pendingApproval(db, binding, accountId));
}

/**
 * In-process access-token lookup for the Portal API (no HTTP round trip): only unexpired CLI
 * tokens issued for the Portal API resource whose grant is still bound to an active session.
 */
export function createAccessTokenResolver(
  provider: Provider,
  db: Db,
  config: Config,
  bindings: Bindings,
): AccessTokenResolver {
  const audience = portalResource(config);
  return async (value) => {
    if (!value || value.length > 512) return null;
    const token = await provider.AccessToken.find(value);
    if (
      !token?.isValid ||
      token.clientId !== CLI_CLIENT_ID ||
      token.aud !== audience ||
      !token.accountId ||
      !token.grantId
    )
      return null;
    const grant = await provider.Grant.find(token.grantId);
    if (!grant || grant.clientId !== CLI_CLIENT_ID || grant.accountId !== token.accountId)
      return null;
    const session = await boundSession(db, bindings, token.grantId, token.accountId);
    return session ? { sessionId: session.id, userId: session.userId } : null;
  };
}

/** Resource servers for RFC 8707: opaque, five-minute tokens, for the CLI client only. */
export function cliResourceServer(config: Config, resource: string, clientId: string) {
  if (clientId !== CLI_CLIENT_ID || !cliResources(config).includes(resource)) return null;
  return {
    scope: "",
    audience: resource,
    accessTokenTTL: CLI_ACCESS_TOKEN_SECONDS,
    accessTokenFormat: "opaque" as const,
  };
}

type IssuedToken = {
  kind: string;
  clientId?: string | undefined;
  accountId?: string | undefined;
  aud?: string | string[] | undefined;
  grantId?: string | undefined;
};

/**
 * Claims stored with website-audience CLI access tokens and returned by introspection: the
 * person's profile and only their `website:*` roles. Other tokens carry nothing extra.
 */
export async function cliExtraTokenClaims(db: Db, config: Config, token: IssuedToken) {
  const website = websiteResource(config);
  if (
    token.kind !== "AccessToken" ||
    token.clientId !== CLI_CLIENT_ID ||
    !website ||
    token.aud !== website ||
    !token.accountId
  )
    return undefined;
  const user = await db.user.findUnique({
    where: { id: token.accountId },
    include: { roles: { include: { role: true } } },
  });
  if (!user) return undefined;
  return {
    hsulab_roles: user.roles.map((row) => row.role.key).filter((key) => key.startsWith("website:")),
    email: user.email,
    email_verified: Boolean(user.emailVerifiedAt),
    name: user.displayName,
    preferred_username: user.username,
  };
}

/**
 * Who may introspect a CLI token: only the website's confidential client, only for tokens
 * issued for the website API, and only while the bound central session (and account) is active.
 */
export async function cliIntrospectionAllowed(
  db: Db,
  config: Config,
  bindings: Bindings,
  ctx: KoaContextWithOIDC,
  token: IssuedToken,
): Promise<boolean> {
  const caller = ctx.oidc.client;
  const website = websiteResource(config);
  if (
    !caller ||
    !website ||
    caller.clientId !== config.WEBSITE_DIRECTORY_CLIENT_ID ||
    caller.clientAuthMethod === "none" ||
    token.kind !== "AccessToken" ||
    token.aud !== website ||
    !token.accountId ||
    !token.grantId
  )
    return false;
  return Boolean(await boundSession(db, bindings, token.grantId, token.accountId));
}
