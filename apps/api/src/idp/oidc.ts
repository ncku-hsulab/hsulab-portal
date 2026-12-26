import { isSameOriginPost } from "./same-origin.ts";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { isIP } from "node:net";
import Provider, { errors, interactionPolicy } from "oidc-provider";
import type {
  ClientMetadata,
  Configuration,
  InteractionResults,
  JWKS,
  KoaContextWithOIDC,
} from "oidc-provider";
import { z } from "zod";
import type { Config } from "../lib/config.ts";
import type { Db } from "../lib/db.ts";
import { isTrustedProxy } from "../lib/device.ts";
import { useAutomationGrant } from "../features/automation/sign-in.ts";
import { centralSessionActive, oidcAdapter } from "./oidc-adapter.ts";
import {
  cookieFromHeader,
  effectiveRoles,
  isActiveSession,
  isRecentSignIn,
  isStrongFactor,
  sessionCookieName,
  sessionDigest,
} from "../lib/security.ts";
import { serveMemberDirectory } from "./member-directory.ts";
import { escapeHtml } from "../lib/html-page.ts";
import {
  continuePage,
  consentPage,
  loggedOutPage,
  logoutPage,
  returnApp,
  statusPage,
} from "./pages.ts";
import { oidcFailureReason } from "./sign-in-errors.ts";
import {
  dropUnregisteredReturn,
  logoutRecovery,
  notFinishedMessage,
  type LogoutTarget,
} from "./logout-recovery.ts";
import { deploymentClient, oidcClientVersions } from "../features/application-sso/settings.ts";
import {
  CLI_CLIENT_ID,
  CLI_CONNECT_SCOPE,
  CLI_DEVICE_CODE_SECONDS,
  CLI_MACHINE_PARAM,
  cliClientMetadata,
  websiteResource,
} from "../features/cli-access/client.ts";
import { cliGrantScope } from "../features/cli-access/session.ts";
import { cliDeviceFlow, useCliDeviceFlow } from "../features/cli-access/device-flow.ts";
import { cliPageCsp, pageNonce, usedLinkPage } from "../features/cli-access/pages.ts";
import {
  approveCliInteraction,
  claimCliRequest,
  cliBrowserConfirmation,
  cliLoginRequired,
  cliRequestKey,
  cliStepUpRequested,
  openCliRequest,
  readDecisionForm,
  useCliActivation,
  useCliHandOver,
} from "../features/cli-access/interaction.ts";
import {
  deviceLinkOffer,
  verifyLinkAssertion,
  type ApprovedLink,
} from "../features/cli-access/device-link-approval.ts";
import {
  consentOwner,
  consentOwnerInclude,
  grantConsent,
  hasConsent,
  ownedByMember as memberOwned,
  ownerName,
  sharedData,
} from "../features/account/app-consent.ts";
import { CONNECT_KEY_PARAM, DEVICE_LINK_PARAM } from "../features/connect-bridge/device-link.ts";
import {
  cliExtraTokenClaims,
  cliGrantUsable,
  cliIntrospectionAllowed,
  cliResourceServer,
} from "../features/cli-access/tokens.ts";

const clientSchema = z
  .array(
    z
      .object({
        client_id: z.string().min(1),
        redirect_uris: z.array(z.url()).min(1),
        token_endpoint_auth_method: z.enum(["none", "client_secret_basic", "client_secret_post"]),
        id_token_signed_response_alg: z.enum(["ES256", "RS256"]),
        client_secret: z.string().min(32).optional(),
      })
      .passthrough(),
  )
  .min(0);

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when OIDC is enabled`);
  return value;
}

/** The website directory and clients configured by deployment: never asked about, whoever owns them. */
const firstPartyClient = (config: Config, clientId: string) =>
  clientId === config.WEBSITE_DIRECTORY_CLIENT_ID || Boolean(deploymentClient(config, clientId));

export function createOidcProvider(config: Config, db: Db): Provider {
  const issuer = required(config.OIDC_ISSUER, "OIDC_ISSUER");
  const parsedIssuer = new URL(issuer);
  if (
    parsedIssuer.protocol !== "https:" &&
    !["127.0.0.1", "localhost"].includes(parsedIssuer.hostname)
  )
    throw new Error("OIDC issuer requires HTTPS");
  if (parsedIssuer.pathname !== "/" || parsedIssuer.search || parsedIssuer.hash)
    throw new Error("OIDC issuer must be an origin without a path");
  const key = Buffer.from(required(config.OIDC_STORAGE_KEY, "OIDC_STORAGE_KEY"), "base64");
  if (key.length !== 32) throw new Error("OIDC_STORAGE_KEY must decode to 32 bytes");
  const keys = z
    .array(z.string().min(32))
    .min(2)
    .parse(JSON.parse(required(config.OIDC_COOKIE_KEYS, "OIDC_COOKIE_KEYS")));
  const jwks = z
    .object({
      keys: z
        .array(z.object({ kty: z.string(), kid: z.string(), d: z.string() }).passthrough())
        .min(1),
    })
    .parse(JSON.parse(required(config.OIDC_JWKS_JSON, "OIDC_JWKS_JSON"))) as JWKS;
  const clients = clientSchema.parse(
    JSON.parse(config.OIDC_CLIENTS_JSON ?? "[]"),
  ) as ClientMetadata[];
  if (!jwks.keys.some((signingKey) => signingKey.kty === "EC"))
    throw new Error(`OIDC client ${CLI_CLIENT_ID} requires an EC (ES256) signing key`);
  for (const client of clients) {
    if (client.client_id === CLI_CLIENT_ID)
      throw new Error(`OIDC client ID ${CLI_CLIENT_ID} is reserved for the built-in CLI`);
    const signingKeyType = client.id_token_signed_response_alg === "ES256" ? "EC" : "RSA";
    if (!jwks.keys.some((signingKey) => signingKey.kty === signingKeyType))
      throw new Error(`OIDC client ${client.client_id} has no matching signing key`);
    if (client.token_endpoint_auth_method !== "none" && !client.client_secret)
      throw new Error("Confidential OIDC client requires a secret");
    if (client.token_endpoint_auth_method === "none" && client.client_secret)
      throw new Error("Public OIDC client cannot have a secret");
    if (
      client.grant_types?.some(
        (grant) => grant !== "authorization_code" && grant !== "refresh_token",
      )
    )
      throw new Error("Only authorization_code and refresh_token grants are supported");
    if (
      client.grant_types?.includes("refresh_token") &&
      client.token_endpoint_auth_method === "none"
    )
      throw new Error("Refresh tokens are limited to confidential clients");
    if (client.response_types?.some((response) => response !== "code"))
      throw new Error("Only code response clients are supported");
  }
  const https = parsedIssuer.protocol === "https:";
  const adapter = oidcAdapter(db, key, config);
  const bindings = adapter("CentralSessionBinding");
  const policy = interactionPolicy.base();
  policy.add(new interactionPolicy.Prompt({ name: "select_account", requestable: true }), 1);
  // A member's app without a current consent always goes through the interaction, which asks
  // (also after 撤銷, when the provider would otherwise reuse the earlier grant).
  policy.get("consent")?.checks.add(
    new interactionPolicy.Check(
      "member_app_consent",
      "The person has not agreed to this member's app",
      async (ctx) => {
        const accountId = ctx.oidc.session?.accountId;
        const clientId = ctx.oidc.client?.clientId;
        if (!accountId || !clientId || clientId === CLI_CLIENT_ID) return false;
        if (firstPartyClient(config, clientId)) return false;
        const app = await db.application.findUnique({
          where: { oidcClientId: clientId },
          include: consentOwnerInclude,
        });
        const owner = app ? consentOwner(app) : null;
        return Boolean(app && owner && !(await hasConsent(db, accountId, app.id, owner)));
      },
    ),
  );
  const loginPrompt = policy.get("login");
  if (!loginPrompt) throw new Error("OIDC login prompt is unavailable");
  loginPrompt.checks.add(
    new interactionPolicy.Check(
      "fresh_strong_auth",
      "The application requires a new strong sign-in",
      (ctx) => !ctx.oidc.result?.login && ctx.oidc.client?.metadata().fresh_strong_auth === true,
      () => ({ verifyAfter: Date.now() }),
    ),
  );
  loginPrompt.checks.add(
    new interactionPolicy.Check(
      "central_session",
      "Central login is missing or no longer valid",
      async (ctx) => {
        const accountId = ctx.oidc.session?.accountId;
        if (!accountId) return false;
        // The CLI never reuses the browser's session or an earlier grant.
        if (ctx.oidc.client?.clientId === CLI_CLIENT_ID) return cliLoginRequired(ctx, db, bindings);
        const token = readSessionCookie(ctx.req, sessionCookieName(config.PUBLIC_ORIGIN));
        if (!token) return true;
        const session = await db.session.findUnique({
          where: { tokenHash: sessionDigest(token) },
          select: {
            id: true,
            userId: true,
            revokedAt: true,
            expiresAt: true,
            recoveryOnly: true,
            user: { select: { status: true, mfaRecoveryRequired: true } },
          },
        });
        if (!isActiveSession(session) || session.userId !== accountId) return true;
        // The browser's existing grant keeps the central session that approved it. After a new
        // central login (logout, or a role change that revoked every session) that binding is
        // stale, and reusing the grant would issue codes no token request can redeem. Running
        // the login step again rebinds the grant to the current session.
        const clientId = ctx.oidc.client?.clientId;
        const grantId = clientId ? ctx.oidc.session?.grantIdFor(clientId) : undefined;
        if (!grantId) return false;
        const binding = await bindings.find(grantId);
        return binding?.sessionId !== session.id;
      },
    ),
  );
  /** Whether this browser still holds a Portal sign-in (the one `/auth/logout` ends). */
  async function portalSignInActive(req: IncomingMessage): Promise<boolean> {
    const token = readSessionCookie(req, sessionCookieName(config.PUBLIC_ORIGIN));
    if (!token) return false;
    const session = await db.session.findUnique({
      where: { tokenHash: sessionDigest(token) },
      select: {
        revokedAt: true,
        expiresAt: true,
        recoveryOnly: true,
        user: { select: { status: true, mfaRecoveryRequired: true } },
      },
    });
    return isActiveSession(session, true);
  }

  /** The return address an end-session request named, if its client registered it. */
  async function requestedReturn(ctx: KoaContextWithOIDC): Promise<LogoutTarget | undefined> {
    if (ctx.oidc.route !== "end_session") return undefined;
    const params = ctx.oidc.params as Record<string, unknown> | undefined;
    const uri = params?.post_logout_redirect_uri;
    if (typeof uri !== "string") return undefined;
    const clientId =
      ctx.oidc.client?.clientId ??
      (typeof params?.client_id === "string"
        ? params.client_id
        : hintAudience(params?.id_token_hint));
    const client = clientId
      ? await ctx.oidc.provider.Client.find(clientId).catch(() => undefined)
      : undefined;
    const state = typeof params?.state === "string" ? params.state : undefined;
    return { uri, state, registered: Boolean(client?.postLogoutRedirectUriAllowed(uri)) };
  }

  const configuration: Configuration = {
    adapter,
    // Configured clients also go through the adapter, allowing app-specific DB overrides. The
    // built-in CLI is the only static client: no Application row can replace or edit it.
    clients: [cliClientMetadata],
    jwks,
    cookies: {
      names: {
        session: https ? "__Host-hsulab_oidc" : "hsulab_oidc_dev",
        interaction: https ? "__Host-hsulab_interaction" : "hsulab_interaction_dev",
        // oidc-provider scopes this cookie to /auth/:uid; __Host- requires Path=/.
        resume: https ? "__Secure-hsulab_resume" : "hsulab_resume_dev",
      },
      keys,
      long: { secure: https, httpOnly: true, sameSite: "lax", path: "/" },
      short: { secure: https, httpOnly: true, sameSite: "lax", path: "/" },
    },
    features: {
      devInteractions: { enabled: false },
      registration: { enabled: false },
      revocation: { enabled: true },
      introspection: {
        enabled: true,
        allowedPolicy: async (ctx, client, token) => {
          if (token.clientId === CLI_CLIENT_ID)
            return cliIntrospectionAllowed(db, config, bindings, ctx, token);
          // oidc-provider's default for every other token.
          return !(client.clientAuthMethod === "none" && token.clientId !== client.clientId);
        },
      },
      deviceFlow: cliDeviceFlow(config, db, issuer),
      // RFC 8707: the CLI's access tokens name exactly one API; nothing else may ask for one.
      resourceIndicators: {
        enabled: true,
        defaultResource: (_ctx, _client, oneOf) => oneOf,
        useGrantedResource: () => false,
        getResourceServerInfo: async (ctx, resource, client) => {
          const server = cliResourceServer(config, resource, client.clientId);
          if (!server) throw new errors.InvalidTarget();
          // The website API is for full CLI sessions only: a connect-only grant never gets it.
          const grantId =
            ctx.oidc.entities.AuthorizationCode?.grantId ??
            ctx.oidc.entities.DeviceCode?.grantId ??
            ctx.oidc.entities.RefreshToken?.grantId;
          if (
            resource === websiteResource(config) &&
            typeof grantId === "string" &&
            (await cliGrantScope(db, bindings, grantId)) === "CONNECT"
          )
            throw new errors.InvalidTarget();
          return server;
        },
      },
      rpInitiatedLogout: {
        enabled: true,
        logoutSource: async (ctx, form) => {
          const nonce = randomBytes(16).toString("base64");
          // Browsers apply form-action to the redirect after the POST too, so the registered
          // return address (already validated by oidc-provider) must be allowed as well.
          const returnTo = ctx.oidc.session?.state?.postLogoutRedirectUri;
          const returnOrigin = typeof returnTo === "string" ? new URL(returnTo).origin : "";
          ctx.set(
            "Content-Security-Policy",
            `default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; form-action 'self' ${returnOrigin}; base-uri 'none'; frame-ancestors 'none'`.replace(
              "'self' ;",
              "'self';",
            ),
          );
          ctx.body = logoutPage(form, nonce);
        },
        postLogoutSuccessSource: async (ctx) => {
          ctx.set(
            "Content-Security-Policy",
            "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
          );
          ctx.body = loggedOutPage(config.PUBLIC_ORIGIN);
        },
      },
    },
    extraClientMetadata: {
      properties: ["require_pkce", "fresh_strong_auth"],
      validator: (_ctx, key, value, metadata) => {
        if (value !== undefined && typeof value !== "boolean")
          throw new Error("Invalid OIDC verification policy");
        if (key !== "require_pkce") return;
        if (
          value === false &&
          (metadata.token_endpoint_auth_method === "none" ||
            !metadata.client_secret ||
            !metadata.redirect_uris?.length ||
            metadata.redirect_uris.some((uri) => new URL(uri).protocol !== "https:"))
        )
          throw new Error("Disabling PKCE requires a confidential HTTPS client");
      },
    },
    pkce: { required: (_ctx, client) => client.metadata().require_pkce !== false },
    extraParams: ["device_name", DEVICE_LINK_PARAM, CONNECT_KEY_PARAM, CLI_MACHINE_PARAM],
    extraTokenClaims: (_ctx, token) => cliExtraTokenClaims(db, config, bindings, token),
    // Refresh tokens let confidential first-party apps renew their short sessions without a
    // browser round trip. Each use re-checks the bound central session (findAccount), so
    // central logout, revocation, disabling or role removal still cut access within minutes.
    issueRefreshToken: async (_ctx, client) => client.grantTypeAllowed("refresh_token"),
    // The CLI (public client) rotates; reusing a rotated token revokes the whole grant.
    rotateRefreshToken: (ctx) => ctx.oidc.client?.clientId === CLI_CLIENT_ID,
    // Lifetime is governed by the central-session binding, not the IdP's own cookie session.
    expiresWithSession: async () => false,
    ttl: {
      RefreshToken: CENTRAL_BINDING_SECONDS,
      AccessToken: 300,
      AuthorizationCode: 60,
      IdToken: 300,
      Grant: CENTRAL_BINDING_SECONDS,
      Session: 3600,
      Interaction: CLI_REQUEST_SECONDS,
      DeviceCode: CLI_DEVICE_CODE_SECONDS,
    },
    renderError: async (ctx, out) => {
      ctx.type = "html";
      ctx.set("Cache-Control", "no-store");
      ctx.set(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'",
      );
      // A logout that cannot finish never shows the sign-in error (see logout-recovery.ts).
      if (ctx.oidc?.route === "end_session" || ctx.oidc?.route === "end_session_confirm") {
        const recovery = logoutRecovery({
          signInActive: await portalSignInActive(ctx.req),
          target: await requestedReturn(ctx),
        });
        if (recovery.kind === "continue") {
          ctx.redirect(recovery.location);
          ctx.status = 303;
          return;
        }
        if (recovery.kind === "signed-out") {
          ctx.status = 200;
          ctx.body = loggedOutPage(config.PUBLIC_ORIGIN);
          return;
        }
        ctx.body = statusPage(
          "登出沒有完成",
          notFinishedMessage(ctx.oidc.route),
          config.PUBLIC_ORIGIN,
        );
        return;
      }
      // The app the request named: its own way back (the CLI has no page to return to), and
      // for a client oidc-provider refused, whether it is disabled or not registered at all.
      const params = ctx.oidc?.params as
        | { client_id?: unknown; redirect_uri?: unknown }
        | undefined;
      const named = ctx.oidc?.client?.clientId ?? params?.client_id;
      const app =
        typeof named === "string" && named.length <= 200 && named !== CLI_CLIENT_ID
          ? await db.application
              .findUnique({
                where: { oidcClientId: named },
                select: {
                  name: true,
                  url: true,
                  enabled: true,
                  sso: { select: { revokedAt: true } },
                },
              })
              .catch(() => null)
          : null;
      ctx.body = statusPage(
        "登入無法完成",
        oidcFailureReason(
          out,
          params,
          app && { enabled: app.enabled, revoked: Boolean(app.sso?.revokedAt) },
        ),
        config.PUBLIC_ORIGIN,
        returnApp(app),
      );
    },
    // `connect`: the CLI's connect-only scope (CLI sessions, features/cli-access). Registered so a
    // client may name it; what it allows is decided by the CLI session row (api-guard).
    // The provider's defaults (openid, offline_access) plus the CLI's connect-only scope; a value
    // here replaces the defaults, so they are listed.
    scopes: ["openid", "offline_access", CLI_CONNECT_SCOPE],
    claims: {
      openid: ["sub"],
      profile: ["name", "preferred_username"],
      email: ["email", "email_verified"],
      roles: ["hsulab_roles"],
    },
    findAccount: async (ctx, subject, token) => {
      const clientId = ctx.oidc.client?.clientId;
      if (!clientId) return undefined;
      // Tokens are only as good as the central session that approved the grant.
      if (token && "grantId" in token && typeof token.grantId === "string") {
        const usable =
          clientId === CLI_CLIENT_ID
            ? await cliGrantUsable(ctx, db, bindings, token.grantId, subject)
            : await centralSessionActive(db, bindings, token.grantId, subject);
        if (!usable) return undefined;
      }
      if (clientId === CLI_CLIENT_ID) return cliAccount(db, subject);
      const [user, app] = await Promise.all([
        db.user.findUnique({
          where: { id: subject },
          include: { roles: { include: { role: true } } },
        }),
        db.application.findUnique({
          where: { oidcClientId: clientId },
          include: { roles: { include: { role: true } }, ...consentOwnerInclude },
        }),
      ]);
      if (
        !user ||
        user.status !== "ACTIVE" ||
        user.mfaRecoveryRequired ||
        !app ||
        !app.enabled ||
        app.type !== "OIDC"
      )
        return undefined;
      const roles = new Set(
        effectiveRoles(
          user,
          user.roles.map((row) => row.role.key),
        ),
      );
      if (!app.roles.some((rule) => roles.has(rule.role.key))) return undefined;
      // Apps owned by a non-administrator (or by a team role) learn only the roles that admit
      // someone to them, not the person's full role list (e.g. who is a Portal administrator).
      // The lab's own apps (the admin role, or an administrator) learn them all.
      const ownedByMember = memberOwned(app);
      // A member's app learns nothing until the person said yes to it, and revoking ends it: its
      // tokens (code, access, refresh) resolve only with a current consent. The authorization step
      // itself (no token) still finds the account, so the interaction can ask.
      const consentFor = firstPartyClient(config, clientId) ? null : consentOwner(app);
      if (consentFor && token && !(await hasConsent(db, user.id, app.id, consentFor)))
        return undefined;
      const admitting = new Set(app.roles.map((rule) => rule.role.key));
      const appRoles = [...roles].filter(
        (role) =>
          (clientId !== config.WEBSITE_DIRECTORY_CLIENT_ID ||
            ["website:member", "website:editor", "website:admin"].includes(role)) &&
          (!ownedByMember || admitting.has(role)),
      );
      if (appRoles.length === 0) return undefined;
      const nasAccount = app.requiresNasAccount
        ? await db.nasAccount.findUnique({ where: { userId: user.id } })
        : null;
      if (
        app.requiresNasAccount &&
        (!nasAccount ||
          nasAccount.status !== "ACTIVE" ||
          nasAccount.nasUid === null ||
          user.nasTier !== nasAccount.tier)
      )
        return undefined;
      return {
        accountId: user.id,
        claims: async () => ({
          sub: user.id,
          email: user.email,
          email_verified: Boolean(user.emailVerifiedAt),
          name: user.displayName,
          preferred_username: nasAccount?.username ?? user.username,
          hsulab_roles: appRoles,
        }),
      };
    },
    interactions: { policy, url: (_ctx, interaction) => `/interaction/${interaction.uid}` },
  };
  const provider = new Provider(issuer, configuration);
  provider.proxy = config.TRUST_PROXY;
  const endSessionPath = provider.pathFor("end_session");
  // An unregistered post-logout address must not block the logout: oidc-provider would refuse
  // the whole request. It is dropped from the query before oidc-provider reads it (GET only;
  // a POST body is parsed inside the route and still follows oidc-provider's own check). The
  // client is resolved the way oidc-provider resolves it; an unknown client is left to it.
  provider.use(async (ctx, next) => {
    if (ctx.method === "GET" && ctx.path === endSessionPath) {
      const params = new URLSearchParams(ctx.querystring);
      const hint = params.get("id_token_hint");
      const clientId = hint ? hintAudience(hint) : (params.get("client_id") ?? undefined);
      const client = clientId
        ? await provider.Client.find(clientId).catch(() => undefined)
        : undefined;
      if (client) {
        const search = dropUnregisteredReturn(ctx.querystring, (uri) =>
          Boolean(client.postLogoutRedirectUriAllowed(uri)),
        );
        if (search !== undefined) ctx.querystring = search;
      }
    }
    await next();
  });
  // Signing out of an app signs out everywhere: once oidc-provider has ended its own session
  // and revoked the grants, the central Portal session behind this browser ends too.
  provider.use(async (ctx, next) => {
    await next();
    if (ctx.oidc?.route !== "end_session_confirm" || ctx.status !== 303) return;
    const token = readSessionCookie(ctx.req, sessionCookieName(config.PUBLIC_ORIGIN));
    if (token)
      await db.session.updateMany({
        where: { tokenHash: sessionDigest(token), revokedAt: null },
        data: { revokedAt: new Date() },
      });
    ctx.append(
      "Set-Cookie",
      `${sessionCookieName(config.PUBLIC_ORIGIN)}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${https ? "; Secure" : ""}`,
    );
  });
  provider.use(async (ctx, next) => {
    const headers = ctx.req.headers;
    if (
      !isTrustedProxy(ctx.req.socket.remoteAddress, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS)
    ) {
      for (const name of [
        "forwarded",
        "x-forwarded-proto",
        "x-forwarded-host",
        "x-forwarded-port",
        "x-forwarded-for",
        "cf-connecting-ip",
      ])
        delete headers[name];
    } else {
      // Koa reads XFF; collapse it to the verified Cloudflare visitor (or local last hop).
      const forwardedFor = headers["x-forwarded-for"];
      const visitor =
        headers["cf-connecting-ip"] ??
        (typeof forwardedFor === "string" ? forwardedFor.split(",").at(-1)?.trim() : undefined);
      if (typeof visitor === "string" && isIP(visitor)) headers["x-forwarded-for"] = visitor;
      else delete headers["x-forwarded-for"];
    }
    await next();
  });
  // After the forwarded-header cleanup above, so its rate limits see the verified address.
  useCliDeviceFlow(provider, config, db, issuer);
  useCliActivation(provider, db, bindings);
  useCliHandOver(provider, config);
  useAutomationGrant(provider, config, db, bindings);
  return provider;
}

/** How long a loopback sign-in link stays decidable (and remembered as used): the Interaction TTL. */
const CLI_REQUEST_SECONDS = 600;

/** Records which central session approved an OIDC grant (stored beside provider artifacts). */
export const CENTRAL_BINDING_SECONDS = 60 * 60 * 24 * 30;

/**
 * The audience of an id_token_hint, read without verifying it: it only chooses which client's
 * registered return addresses are checked, and a redirect needs one of those anyway.
 */
function hintAudience(hint: unknown): string | undefined {
  if (typeof hint !== "string") return undefined;
  try {
    const payload = JSON.parse(
      Buffer.from(hint.split(".")[1] ?? "", "base64url").toString("utf8"),
    ) as {
      aud?: unknown;
    };
    return typeof payload.aud === "string" ? payload.aud : undefined;
  } catch {
    return undefined;
  }
}

function readSessionCookie(req: IncomingMessage, name: string): string | undefined {
  return cookieFromHeader(req.headers.cookie, name);
}

/** The CLI acts with all of the person's roles, like their own browser session. */
async function cliAccount(db: Db, subject: string) {
  const user = await db.user.findUnique({
    where: { id: subject },
    include: { roles: { include: { role: true } } },
  });
  if (!user || user.status !== "ACTIVE" || user.mfaRecoveryRequired) return undefined;
  const roles = effectiveRoles(
    user,
    user.roles.map((row) => row.role.key),
  );
  return {
    accountId: user.id,
    claims: async () => ({
      sub: user.id,
      email: user.email,
      email_verified: Boolean(user.emailVerifiedAt),
      name: user.displayName,
      preferred_username: user.username,
      hsulab_roles: roles,
    }),
  };
}

function respond(res: ServerResponse, status: number, html: string): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "content-security-policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    "x-content-type-options": "nosniff",
  });
  res.end(html);
}

/** The adapter for grant ↔ central-session bindings (shared by the IdP and the API resolver). */
export function centralSessionBindings(config: Config, db: Db) {
  return oidcAdapter(
    db,
    Buffer.from(required(config.OIDC_STORAGE_KEY, "OIDC_STORAGE_KEY"), "base64"),
  )("CentralSessionBinding");
}

export function createOidcServer(
  config: Config,
  db: Db,
  provider: Provider = createOidcProvider(config, db),
) {
  const bindings = centralSessionBindings(config, db);
  const issuer = new URL(required(config.OIDC_ISSUER, "OIDC_ISSUER"));
  const callback = provider.callback();
  const centralSession = async (req: IncomingMessage) => {
    const token = readSessionCookie(req, sessionCookieName(config.PUBLIC_ORIGIN));
    return token
      ? db.session.findUnique({
          where: { tokenHash: sessionDigest(token) },
          include: { user: { include: { roles: { include: { role: true } } } } },
        })
      : null;
  };
  const toLogin = (res: ServerResponse, path: string, page: "login" | "reauth" = "login") => {
    const returnTo = `${issuer.origin}${path}`;
    res.writeHead(303, {
      location: `${config.PUBLIC_ORIGIN}/${page}?returnTo=${encodeURIComponent(returnTo)}`,
      "cache-control": "no-store",
    });
    res.end();
  };
  return createServer((req, res) =>
    oidcClientVersions.run(new Map(), async () => {
      const path = req.url ?? "/";
      if (path.split("?")[0] === "/api/v1/member-directory")
        return serveMemberDirectory(
          req,
          res,
          provider,
          db,
          config.WEBSITE_DIRECTORY_CLIENT_ID,
          bindings,
        );
      if (!/^\/interaction\/[A-Za-z0-9_-]+$/.test(path)) return callback(req, res);
      if (req.method !== "GET" && req.method !== "POST")
        return respond(
          res,
          405,
          statusPage("無法完成登入", "不支援的請求方式。", config.PUBLIC_ORIGIN),
        );
      try {
        const details = await provider.interactionDetails(req, res);
        const clientId = details.params.client_id;
        if (typeof clientId !== "string")
          return respond(
            res,
            400,
            statusPage(
              "無法完成登入",
              "登入要求無效，請返回原應用重新開始。",
              config.PUBLIC_ORIGIN,
            ),
          );
        if (clientId === CLI_CLIENT_ID) {
          const session = await centralSession(req);
          if (!isActiveSession(session)) return toLogin(res, path);
          if (req.method === "POST" && !isSameOriginPost(req.headers, issuer.origin))
            return respond(
              res,
              403,
              statusPage("無法完成登入", "請在終端機重新執行登入。", config.PUBLIC_ORIGIN),
            );
          if (details.prompt.name !== "login" && details.prompt.name !== "consent")
            return respond(
              res,
              400,
              statusPage("無法完成登入", "請在終端機重新執行登入。", config.PUBLIC_ORIGIN),
            );
          // A re-verification (`max_age=0`) first sends a browser verified more than five
          // minutes ago through 確認是你本人, which returns here.
          const stepUp = await cliStepUpRequested(provider, details);
          let approvedLink: ApprovedLink | null = null;
          if (stepUp && !isRecentSignIn(session.verifiedAt)) return toLogin(res, path, "reauth");
          // The device flow already showed its confirmation on /device; the browser flow shows
          // it here. Nothing is created until 核准 is posted from this origin.
          if (typeof details.deviceCode !== "string") {
            // One link, one decision: after 核准 or 拒絕 the same link only says it was used.
            const requestKey = cliRequestKey(details.params);
            const form = req.method === "POST" ? await readDecisionForm(req) : null;
            const decision = form?.decision ?? null;
            // 核准並加入簽名裝置 (D6) when the CLI sent a device link.
            const offer = await deviceLinkOffer(
              db,
              details.params,
              session.userId,
              config.PUBLIC_ORIGIN,
              issuer.origin,
            );
            if (
              req.method === "POST" &&
              decision !== "approve" &&
              decision !== "deny" &&
              !(decision === "link" && offer?.kind === "offer")
            )
              return respond(
                res,
                400,
                statusPage("無法完成登入", "請在終端機重新執行登入。", config.PUBLIC_ORIGIN),
              );
            if (decision === "link" && offer?.kind === "offer") {
              approvedLink = await verifyLinkAssertion(
                db,
                offer,
                session.userId,
                form?.credential ?? null,
              );
              // A passkey that did not verify is not a decision: the page comes back as it was.
              if (
                !approvedLink &&
                (await openCliRequest(bindings, requestKey, CLI_REQUEST_SECONDS))
              ) {
                const page = cliBrowserConfirmation(
                  req,
                  config,
                  details,
                  path,
                  session.user.username,
                  stepUp,
                  offer,
                  true,
                );
                res.writeHead(400, {
                  "content-type": "text/html; charset=utf-8",
                  "cache-control": "no-store",
                  "content-security-policy": page.csp,
                  "x-content-type-options": "nosniff",
                });
                return res.end(page.html);
              }
            }
            const usable =
              req.method === "GET"
                ? await openCliRequest(bindings, requestKey, CLI_REQUEST_SECONDS)
                : await claimCliRequest(bindings, requestKey, CLI_REQUEST_SECONDS);
            if (!usable) {
              const nonce = pageNonce();
              res.writeHead(410, {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
                "content-security-policy": cliPageCsp(nonce),
                "x-content-type-options": "nosniff",
              });
              return res.end(usedLinkPage({ portalOrigin: config.PUBLIC_ORIGIN, nonce }));
            }
            if (req.method === "GET") {
              const page = cliBrowserConfirmation(
                req,
                config,
                details,
                path,
                session.user.username,
                stepUp,
                offer,
              );
              res.writeHead(200, {
                "content-type": "text/html; charset=utf-8",
                "cache-control": "no-store",
                "content-security-policy": page.csp,
                "x-content-type-options": "nosniff",
              });
              return res.end(page.html);
            }
            if (decision === "deny") {
              await provider.interactionFinished(
                req,
                res,
                { error: "access_denied", error_description: "End-User denied the CLI sign-in" },
                { mergeWithLastSubmission: false },
              );
              return;
            }
          }
          const result = await approveCliInteraction(
            { provider, config, bindings },
            req,
            details,
            session,
            approvedLink ?? undefined,
          );
          await provider.interactionFinished(req, res, result, { mergeWithLastSubmission: false });
          return;
        }
        const app = await db.application.findUnique({
          where: { oidcClientId: clientId },
          include: { roles: { include: { role: true } }, ...consentOwnerInclude },
        });
        if (!app || !app.enabled || app.type !== "OIDC")
          return respond(
            res,
            403,
            statusPage(
              "應用暫停使用",
              "這個應用未開放單一登入，請聯絡管理員。",
              config.PUBLIC_ORIGIN,
            ),
          );
        const back = returnApp(app);
        const session = await centralSession(req);
        if (!isActiveSession(session)) return toLogin(res, path);
        const userRoles = new Set(
          effectiveRoles(
            session.user,
            session.user.roles.map((row) => row.role.key),
          ),
        );
        const nasAccount = app.requiresNasAccount
          ? await db.nasAccount.findUnique({ where: { userId: session.userId } })
          : null;
        if (
          !app.roles.some((rule) => userRoles.has(rule.role.key)) ||
          (app.requiresNasAccount &&
            (!nasAccount ||
              nasAccount.status !== "ACTIVE" ||
              nasAccount.nasUid === null ||
              session.user.nasTier !== nasAccount.tier))
        )
          return respond(
            res,
            403,
            statusPage(
              "無法前往此應用",
              `你的帳號沒有 ${escapeHtml(app.name)} 的使用權限。請聯絡管理員，或回到單一入口選擇其他應用。`,
              config.PUBLIC_ORIGIN,
            ),
          );
        // Registered first-party apps: a valid central session with an app role completes the
        // login and consent prompts in one server-side step (no confirmation page). POST stays
        // accepted for older pages, with the same-origin check.
        if (req.method === "POST" && !isSameOriginPost(req.headers, issuer.origin))
          return respond(
            res,
            403,
            statusPage("無法完成登入", "請返回原應用重新開始登入。", config.PUBLIC_ORIGIN, back),
          );
        const verifyAfter = details.prompt.details.verifyAfter;
        if (
          typeof verifyAfter === "number" &&
          (!isStrongFactor(session.factor) || session.verifiedAt.getTime() < verifyAfter)
        ) {
          const reauth = new URL("/reauth", config.PUBLIC_ORIGIN);
          reauth.searchParams.set("strong", "1");
          reauth.searchParams.set("fresh", "1");
          reauth.searchParams.set("returnTo", issuer.origin + path);
          res.writeHead(303, { location: reauth.href, "cache-control": "no-store" });
          return res.end();
        }
        // An app a member made asks once per person before it learns who they are (2026-12-09).
        const selecting = String(details.params.prompt ?? "")
          .split(" ")
          .includes("select_account");
        const consentFor = firstPartyClient(config, clientId) ? null : consentOwner(app);
        if (consentFor && !(await hasConsent(db, session.userId, app.id, consentFor))) {
          const scope = typeof details.params.scope === "string" ? details.params.scope : "openid";
          if (req.method === "GET")
            return respond(
              res,
              200,
              consentPage({
                appName: app.name,
                ...(selecting ? { account: session.user.username } : {}),
                owner: ownerName(app),
                shared: sharedData(scope),
                action: path,
              }),
            );
          const form = await readDecisionForm(req);
          if (form?.decision === "deny") {
            await provider.interactionFinished(
              req,
              res,
              { error: "access_denied", error_description: "End-User declined the app" },
              { mergeWithLastSubmission: false },
            );
            return;
          }
          if (
            form?.decision !== "allow" ||
            (selecting && form.credential !== session.user.username)
          )
            return respond(
              res,
              400,
              statusPage("無法完成登入", "請返回原應用重新開始登入。", config.PUBLIC_ORIGIN, back),
            );
          await grantConsent(db, session.userId, app.id, consentFor);
        } else if (selecting) {
          if (req.method === "GET")
            return respond(
              res,
              200,
              continuePage({
                appName: app.name,
                action: path,
                note: "使用 @" + escapeHtml(session.user.username) + " 登入。",
                hiddenFields: { credential: session.user.username },
              }),
            );
          if ((await readDecisionForm(req))?.credential !== session.user.username)
            return respond(
              res,
              400,
              statusPage("帳號已變更", "請重新確認登入帳號。", config.PUBLIC_ORIGIN, back),
            );
        }
        const result: InteractionResults = {};
        if (selecting) result.select_account = {};
        if (details.prompt.name === "login" || details.prompt.name === "select_account")
          result.login = {
            accountId: session.userId,
            amr: [session.authMethod.toLowerCase()],
            ts: Math.floor(session.verifiedAt.getTime() / 1000),
            remember: false,
          };
        else if (details.session?.accountId !== session.userId)
          return respond(
            res,
            400,
            statusPage(
              "無法完成登入",
              "登入狀態已變更，請返回原應用重新登入。",
              config.PUBLIC_ORIGIN,
              back,
            ),
          );
        if (result.login || details.prompt.name === "consent") {
          // A grant approved by an earlier (ended) central session is discarded with all of its
          // tokens rather than rebound, so revoked tokens never become valid again.
          const previous = details.grantId ? await bindings.find(details.grantId) : undefined;
          const reusable = Boolean(details.grantId) && previous?.sessionId === session.id;
          if (details.grantId && !reusable)
            // Keep the running interaction, which carries the same grant id.
            await db.oidcArtifact.deleteMany({
              where: { grantId: details.grantId, kind: { not: "Interaction" } },
            });
          const grant = reusable
            ? await provider.Grant.find(details.grantId!)
            : new provider.Grant({ accountId: session.userId, clientId });
          if (!grant || grant.accountId !== session.userId || grant.clientId !== clientId)
            return respond(
              res,
              400,
              statusPage(
                "無法完成登入",
                "授權資料無效，請返回原應用重新登入。",
                config.PUBLIC_ORIGIN,
                back,
              ),
            );
          grant.addOIDCScope(
            typeof details.params.scope === "string" ? details.params.scope : "openid",
          );
          const grantId = await grant.save();
          result.consent = { grantId };
          await bindings.upsert(
            grantId,
            { grantId, sessionId: session.id },
            CENTRAL_BINDING_SECONDS,
          );
          await provider.interactionFinished(req, res, result, { mergeWithLastSubmission: false });
          return;
        }
        return respond(
          res,
          400,
          statusPage(
            "無法完成登入",
            "不支援的登入步驟，請返回原應用重新開始。",
            config.PUBLIC_ORIGIN,
            back,
          ),
        );
      } catch {
        return respond(
          res,
          400,
          statusPage(
            "登入連結已失效",
            "這個登入步驟已完成或已過期，請重新開啟原本的應用。",
            config.PUBLIC_ORIGIN,
          ),
        );
      }
    }),
  );
}
