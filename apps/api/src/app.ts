import { registerAutomationRoutes } from "./features/automation/routes.ts";
import { validationAnswer } from "./http/validation.ts";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { registerAccountIdentityRoutes } from "./features/account/identity-routes.ts";
import { registerAccountMfaRoutes } from "./features/account/mfa-routes.ts";
import { registerReauthRoutes } from "./features/account/reauth-routes.ts";
import { registerAppRouteRoutes } from "./features/app-routes/routes.ts";
import type { HostLookup } from "./features/app-routes/custom-hosts.ts";
import type { MachineServicePolicy } from "./features/app-routes/machine-target.ts";
import { registerRouteSsoRoutes } from "./features/app-routes/sso-link.ts";
import { registerAccountPasskeyRoutes } from "./features/account/passkey-routes.ts";
import { registerAccountRoutes } from "./features/account/routes.ts";
import { registerEmailRoutes } from "./features/account/email-routes.ts";
import { registerUsernameRoutes } from "./features/account/username-routes.ts";
import { registerAdminAppRoutes } from "./features/admin/apps-routes.ts";
import { registerRoleRoutes } from "./features/roles/routes.ts";
import { registerAppDeletionRoutes } from "./features/admin/app-deletion.ts";
import { registerApplicationLinkRoutes } from "./features/application-links/routes.ts";
import { registerSsoRoutes } from "./features/application-sso/routes.ts";
import { registerNasRoutes } from "./features/nas/routes.ts";
import { registerNasVaultRoutes } from "./features/nas/vault.ts";
import { registerOnboardingRoutes } from "./features/onboarding/routes.ts";
import { registerAccessTokenRoutes } from "./features/access-tokens/routes.ts";
import { registerApiTokenRoutes } from "./features/api-tokens/routes.ts";
import { apiGuard } from "./http/api-guard.ts";
import { signInProtection } from "./features/sign-in-protection/protection.ts";
import { registerSignInProtectionRoutes } from "./features/sign-in-protection/routes.ts";
import type { Verify } from "./features/sign-in-protection/turnstile.ts";
import { portalDocument } from "./http/openapi-doc.ts";
import { registerAppDirectoryRoutes } from "./features/app-directory/routes.ts";
import { registerAdminStatusRoutes } from "./features/admin/status-routes.ts";
import { registerServiceStatusRoutes } from "./features/service-status/routes.ts";
import { registerAdminAuditRoutes } from "./features/admin/audit-routes.ts";
import { registerAdminSecurityRoutes } from "./features/admin/security-routes.ts";
import { registerAdminUserRoutes } from "./features/admin/users-routes.ts";
import { registerAdminRosterRoutes } from "./features/admin/admin-roster-routes.ts";
import { registerKeyRevocationRoutes } from "./features/connect-bridge/key-revocations-me.ts";
import { registerIconRoutes } from "./features/application-icons/routes.ts";
import { maxIconBytes, type IconStorage } from "./features/application-icons/storage.ts";
import {
  configuredProviders,
  type OAuthProvider,
  type ProviderKey,
} from "./features/auth/oauth.ts";
import { registerMfaRoutes } from "./features/auth/mfa-routes.ts";
import { registerOAuthRoutes } from "./features/auth/oauth-routes.ts";
import { registerPasskeyLoginRoutes } from "./features/auth/passkey-routes.ts";
import { registerAuthRoutes } from "./features/auth/routes.ts";
import { registerSignInApprovalRoutes } from "./features/auth/device-approval/approver-routes.ts";
import { registerSignInRequestRoutes } from "./features/auth/device-approval/requester-routes.ts";
import { createPushSender, type PushSender } from "./features/notifications/web-push.ts";
import { registerDestinationRoutes } from "./features/auth/destination.ts";
import { registerDirectoryRoutes } from "./features/directory/routes.ts";
import { registerTabBarRoutes } from "./features/tab-bar/routes.ts";
import { registerClientDiagnostics } from "./features/client-diagnostics/routes.ts";
import { registerInventoryRoutes } from "./features/inventory/routes.ts";
import { registerGateway } from "./features/gateway/gateway.ts";
import { createGuestService } from "./features/gateway-guests/service.ts";
import { registerGuestSignInRoutes } from "./features/gateway-guests/sign-in-routes.ts";
import { guestDirectory } from "./features/gateway-guests/directory.ts";
import { registerRoutePlanner } from "./features/route-planner/routes.ts";
import { registerMailboxAdminRoutes } from "./features/mailbox/admin-routes.ts";
import { registerMailRoutes } from "./features/mailbox/routes.ts";
import { maxMailBytes } from "./features/mailbox/storage.ts";
import { registerNotificationRoutes } from "./features/notifications/routes.ts";
import {
  ANNOUNCEMENT_BODY_LIMIT,
  ANNOUNCEMENT_PATH,
  registerAnnouncementRoutes,
} from "./features/announcements/routes.ts";
import { ALERTS_PATH, registerAlertRoutes } from "./features/alerts/routes.ts";
import { ALERT_BODY_LIMIT } from "./features/alerts/webhook.ts";
import { registerCliConfigRoutes } from "./features/cli-access/routes.ts";
import { registerCliSessionRoutes } from "./features/cli-access/sessions-routes.ts";
import {
  BRIDGE_BODY_LIMIT,
  BRIDGE_PATH,
  registerConnectBridge,
} from "./features/connect-bridge/routes.ts";
import { registerApiDocsRoutes } from "./features/api-docs/routes.ts";
import type { AccessTokenResolver } from "./features/cli-access/tokens.ts";
import { errorSchema, okSchema } from "./http/contracts.ts";
import {
  bearerToken,
  InvalidBearerToken,
  json,
  sessionHelpers,
  type RouteContext,
} from "./http/context.ts";
import { GATEWAY_CHANNEL } from "./lib/change-listener.ts";
import type { NotificationBus } from "./lib/realtime/bus.ts";
import { EventHub, type HubOptions } from "./lib/realtime/hub.ts";
import { registerRealtimeRoutes } from "./features/realtime/routes.ts";
import { httpMetrics } from "./features/observability/http-metrics.ts";
import { registerMetricsRoute } from "./features/observability/routes.ts";
import { observeHub } from "./features/observability/runtime-metrics.ts";
import type { Config } from "./lib/config.ts";
import type { Db } from "./lib/db.ts";
import type { Mailer } from "./lib/mail.ts";

type Dependencies = {
  db: Db;
  config: Config;
  mailer: Mailer;
  /** GitHub / Discord clients; tests pass fakes, otherwise built from the config. */
  oauthProviders?: Map<ProviderKey, OAuthProvider>;
  iconStorage?: IconStorage | null;
  /** In-process CLI access-token lookup (from the OIDC provider); without it Bearer is refused. */
  accessTokens?: AccessTokenResolver;
  /** D12: which machine services may be route targets; by default none (see machine-target.ts). */
  machineServices?: MachineServicePolicy;
  /**
   * The process's LISTEN connection (lib/realtime/bus.ts): wakes waiting gateway agents and
   * feeds the realtime events. Without it agents only poll and /api/v1/events answers 503.
   */
  bus?: NotificationBus;
  /** Realtime stream limits and intervals; tests shorten them. */
  realtime?: HubOptions;
  /** Cloudflare Turnstile's siteverify; tests pass a fake. */
  turnstileVerify?: Verify;
  /** Web Push for sign-in approval requests; tests pass a recorder. */
  sendPush?: PushSender;
  /** Public DNS for custom domains (tests answer it themselves). */
  customHostLookup?: HostLookup;
};

/** Sign-in, sign-out and re-verification issue or renew cookies: browser sessions only. */
const cookieSessionOnly = /^\/api\/v1\/(?:auth|me\/reauth)(?:\/|$)/;
/** Sign-in methods and identity: an automation test account never changes them (it has its key only). */
const automationRefused = /^\/api\/v1\/me\/(?:passkeys|mfa|email|identities|username)(?:\/|$)/;

/**
 * The portal API: shared middleware (security headers, body limit, same-origin writes,
 * no caching), then each feature registers its routes.
 */
export function createApp({
  db,
  config,
  mailer,
  oauthProviders,
  iconStorage,
  accessTokens,
  machineServices,
  bus,
  realtime,
  turnstileVerify,
  sendPush,
  customHostLookup,
}: Dependencies): OpenAPIHono {
  const app = new OpenAPIHono({
    defaultHook: (result, c) => {
      if (!result.success) return c.json(validationAnswer(result.error), 400);
    },
  });
  const origin = new URL(config.PUBLIC_ORIGIN).origin;
  // First, so the time and status include every other middleware's answer.
  app.use("*", httpMetrics());
  app.use("*", secureHeaders());
  const normalLimit = bodyLimit({
    maxSize: 16_384,
    onError: (c) => c.json({ error: "body_too_large" }, 413),
  });
  const iconLimit = bodyLimit({
    maxSize: maxIconBytes,
    onError: (c) => c.json({ error: "icon_too_large" }, 413),
  });
  const bridgeLimit = bodyLimit({
    maxSize: BRIDGE_BODY_LIMIT,
    onError: (c) => c.json({ error: "body_too_large" }, 413),
  });
  const alertLimit = bodyLimit({
    maxSize: ALERT_BODY_LIMIT,
    onError: (c) => c.json({ error: "body_too_large" }, 413),
  });
  const announcementLimit = bodyLimit({
    maxSize: ANNOUNCEMENT_BODY_LIMIT,
    onError: (c) => c.json({ error: "body_too_large" }, 413),
  });
  const mailLimit = bodyLimit({
    maxSize: maxMailBytes,
    onError: (c) => c.json({ error: "mail_too_large" }, 413),
  });
  app.use("/api/v1/*", (c, next) =>
    (c.req.method === "POST" && c.req.path === "/api/v1/internal/mail/ingest"
      ? mailLimit
      : c.req.method === "POST" &&
          /^\/api\/v1\/admin\/apps\/[^/]+(?:\/links\/[^/]+)?\/icon$/.test(c.req.path)
        ? iconLimit
        : c.req.method === "POST" && BRIDGE_PATH.test(c.req.path)
          ? bridgeLimit
          : c.req.method === "POST" && c.req.path === ALERTS_PATH
            ? alertLimit
            : ANNOUNCEMENT_PATH.test(c.req.path)
              ? announcementLimit
              : normalLimit)(c, next),
  );
  app.use("/api/v1/*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    if (!["GET", "HEAD", "OPTIONS"].includes(c.req.method)) {
      const requestOrigin = c.req.header("origin");
      if (
        !c.req.path.startsWith("/api/v1/internal/mail/") &&
        // Bearer-token only and never reads cookies, so a browser cannot be made to call them.
        !c.req.path.startsWith("/api/v1/gateway-agent/") &&
        // Authorized by a one-time token only; cookies are never read.
        c.req.path !== "/api/v1/notifications/act" &&
        // The CLI's key sign-in challenge: no cookie is read and nothing is granted by it.
        c.req.path !== "/api/v1/cli/automation/challenge" &&
        // A browser cannot attach Authorization cross-origin without CORS, which Portal never
        // grants; with Bearer present, cookies are ignored (authenticateRequest).
        bearerToken(c) === null &&
        requestOrigin !== origin
      )
        return c.json({ error: "invalid_origin" }, 403);
    }
    if (bearerToken(c) !== null && cookieSessionOnly.test(c.req.path))
      return c.json({ error: "bearer_not_allowed" }, 401);
    await next();
  });

  const { authenticateRequest, clearSessionCookie } = sessionHelpers(
    db,
    config,
    origin,
    accessTokens,
  );
  app.use("/api/v1/me/*", async (c, next) => {
    if (
      bearerToken(c) !== null &&
      !["GET", "HEAD", "OPTIONS"].includes(c.req.method) &&
      automationRefused.test(c.req.path)
    ) {
      const auth = await authenticateRequest(c).catch(() => null);
      if (auth?.automation) return c.json({ error: "automation_account" }, 403);
    }
    await next();
  });
  app.use("/api/v1/*", apiGuard({ db, config, authenticateRequest }));
  const context: RouteContext = {
    app,
    db,
    config,
    mailer,
    origin,
    authenticateRequest,
    clearSessionCookie,
    protection: signInProtection({
      db,
      config,
      ...(turnstileVerify && { verify: turnstileVerify }),
    }),
  };

  app.openapi(
    createRoute({ method: "get", path: "/health", responses: { 200: json(okSchema) } }),
    (c) => c.json({ ok: true as const }),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/version",
      description: "The release this API runs (null in development), for the account menu.",
      responses: {
        200: json(z.object({ version: z.string().nullable() }).openapi("PortalVersion")),
        401: json(errorSchema),
      },
    }),
    async (c) => {
      // Signed-in only: the release is nobody else's business.
      if (!(await authenticateRequest(c))) return c.json({ error: "unauthorized" }, 401);
      return c.json({ version: config.PORTAL_VERSION ?? null }, 200);
    },
  );

  registerCliConfigRoutes(context);
  registerCliSessionRoutes(context);
  const guests = createGuestService(db, config, mailer);
  registerAuthRoutes(context, guests);
  const approvalDeps = {
    sendPush: sendPush ?? createPushSender(config),
  };
  registerSignInRequestRoutes(context, approvalDeps);
  registerSignInApprovalRoutes(context, approvalDeps);
  registerPasskeyLoginRoutes(context);
  registerMfaRoutes(context);
  const providers = oauthProviders ?? configuredProviders(config);
  const enabledProviders = [...providers.keys()];
  registerOAuthRoutes(context, providers);
  registerAccountRoutes(context);
  registerUsernameRoutes(context);
  registerEmailRoutes(context);
  registerClientDiagnostics(context);
  registerAccountPasskeyRoutes(context, enabledProviders);
  registerAccountIdentityRoutes(context, enabledProviders);
  registerAccountMfaRoutes(context);
  registerReauthRoutes(context);
  registerAppRouteRoutes(context, machineServices, guests, customHostLookup);
  registerAppDeletionRoutes(context);
  registerRouteSsoRoutes(context);
  registerDirectoryRoutes(context);
  registerTabBarRoutes(context);
  registerAdminUserRoutes(context);
  registerAdminRosterRoutes(context);
  registerKeyRevocationRoutes(context);
  registerAutomationRoutes(context);
  registerAdminSecurityRoutes(context);
  registerAdminAuditRoutes(context);
  registerAdminStatusRoutes(context);
  registerServiceStatusRoutes(context);
  registerInventoryRoutes(context);
  registerAdminAppRoutes(context);
  registerRoleRoutes(context);
  registerApplicationLinkRoutes(context);
  registerSsoRoutes(context);
  registerNasRoutes(context);
  registerNasVaultRoutes(context);
  registerOnboardingRoutes(context);
  registerAccessTokenRoutes(context);
  registerApiTokenRoutes(context);
  registerSignInProtectionRoutes(context);
  registerAppDirectoryRoutes(context, guestDirectory(guests));
  registerIconRoutes(context, iconStorage);
  registerDestinationRoutes(context, iconStorage);
  registerRoutePlanner(app, db, config.PUBLIC_ORIGIN, authenticateRequest);
  registerMailboxAdminRoutes(context);
  registerMailRoutes(context);
  registerNotificationRoutes(context);
  registerAnnouncementRoutes(context);
  registerAlertRoutes(context);
  registerConnectBridge(context, bus?.changes(GATEWAY_CHANNEL));
  // The public document leaves out internal operations; the full one is exported for types.
  let publicDocument: string | null = null;
  app.get("/api/openapi.json", (c) => {
    publicDocument ??= JSON.stringify(portalDocument(app, origin, true));
    return c.body(publicDocument, 200, { "content-type": "application/json" });
  });
  registerApiDocsRoutes(app);
  registerGateway(app, config, db, guests, bus?.changes(GATEWAY_CHANNEL));
  const hub = bus ? new EventHub(db, bus, realtime) : null;
  hub?.start();
  if (hub) observeHub(hub);
  registerRealtimeRoutes(context, hub);
  registerGuestSignInRoutes(app, db, config, guests, context.protection);
  registerMetricsRoute(app, config);
  app.onError((error) =>
    error instanceof InvalidBearerToken
      ? new Response(JSON.stringify({ error: "invalid_token" }), {
          status: 401,
          headers: {
            "content-type": "application/json",
            "cache-control": "private, no-store",
            "www-authenticate": 'Bearer error="invalid_token"',
          },
        })
      : new Response(JSON.stringify({ error: "internal_error" }), {
          status: 500,
          headers: { "content-type": "application/json" },
        }),
  );
  return app;
}
