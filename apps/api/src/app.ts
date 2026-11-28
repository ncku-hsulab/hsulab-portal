import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { secureHeaders } from "hono/secure-headers";
import { registerAccountIdentityRoutes } from "./features/account/identity-routes.ts";
import { registerAccountMfaRoutes } from "./features/account/mfa-routes.ts";
import { registerReauthRoutes } from "./features/account/reauth-routes.ts";
import { registerAppRouteRoutes } from "./features/app-routes/routes.ts";
import { registerRouteSsoRoutes } from "./features/app-routes/sso-link.ts";
import { registerAccountPasskeyRoutes } from "./features/account/passkey-routes.ts";
import { registerAccountRoutes } from "./features/account/routes.ts";
import { registerEmailRoutes } from "./features/account/email-routes.ts";
import { registerUsernameRoutes } from "./features/account/username-routes.ts";
import { registerAdminAppRoutes } from "./features/admin/apps-routes.ts";
import { registerApplicationLinkRoutes } from "./features/application-links/routes.ts";
import { registerSsoRoutes } from "./features/application-sso/routes.ts";
import { registerNasRoutes } from "./features/nas/routes.ts";
import { registerNasVaultRoutes } from "./features/nas/vault.ts";
import { registerOnboardingRoutes } from "./features/onboarding/routes.ts";
import { registerAccessTokenRoutes } from "./features/access-tokens/routes.ts";
import { registerAdminStatusRoutes } from "./features/admin/status-routes.ts";
import { registerServiceStatusRoutes } from "./features/service-status/routes.ts";
import { registerAdminAuditRoutes } from "./features/admin/audit-routes.ts";
import { registerAdminSecurityRoutes } from "./features/admin/security-routes.ts";
import { registerAdminUserRoutes } from "./features/admin/users-routes.ts";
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
import { registerDestinationRoutes } from "./features/auth/destination.ts";
import { registerDirectoryRoutes } from "./features/directory/routes.ts";
import { registerClientDiagnostics } from "./features/client-diagnostics/routes.ts";
import { registerInventoryRoutes } from "./features/inventory/routes.ts";
import { registerGateway } from "./features/gateway/gateway.ts";
import { registerRoutePlanner } from "./features/route-planner/routes.ts";
import { registerMailboxAdminRoutes } from "./features/mailbox/admin-routes.ts";
import { registerMailRoutes } from "./features/mailbox/routes.ts";
import { maxMailBytes } from "./features/mailbox/storage.ts";
import { registerNotificationRoutes } from "./features/notifications/routes.ts";
import { okSchema } from "./http/contracts.ts";
import { json, sessionHelpers, type RouteContext } from "./http/context.ts";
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
};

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
}: Dependencies): OpenAPIHono {
  const app = new OpenAPIHono();
  const origin = new URL(config.PUBLIC_ORIGIN).origin;
  app.use("*", secureHeaders());
  const normalLimit = bodyLimit({
    maxSize: 16_384,
    onError: (c) => c.json({ error: "body_too_large" }, 413),
  });
  const iconLimit = bodyLimit({
    maxSize: maxIconBytes,
    onError: (c) => c.json({ error: "icon_too_large" }, 413),
  });
  const mailLimit = bodyLimit({
    maxSize: maxMailBytes,
    onError: (c) => c.json({ error: "mail_too_large" }, 413),
  });
  app.use("/api/v1/*", (c, next) =>
    (c.req.method === "POST" && c.req.path === "/api/v1/internal/mail/ingest"
      ? mailLimit
      : c.req.method === "POST" && /^\/api\/v1\/admin\/apps\/[^/]+\/icon$/.test(c.req.path)
        ? iconLimit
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
        requestOrigin !== origin
      )
        return c.json({ error: "invalid_origin" }, 403);
    }
    await next();
  });

  const { authenticate, clearSessionCookie } = sessionHelpers(db, config, origin);
  const context: RouteContext = {
    app,
    db,
    config,
    mailer,
    origin,
    authenticate,
    clearSessionCookie,
  };

  app.openapi(
    createRoute({ method: "get", path: "/health", responses: { 200: json(okSchema) } }),
    (c) => c.json({ ok: true as const }),
  );

  registerAuthRoutes(context);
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
  registerAppRouteRoutes(context);
  registerRouteSsoRoutes(context);
  registerDirectoryRoutes(context);
  registerAdminUserRoutes(context);
  registerAdminSecurityRoutes(context);
  registerAdminAuditRoutes(context);
  registerAdminStatusRoutes(context);
  registerServiceStatusRoutes(context);
  registerInventoryRoutes(context);
  registerAdminAppRoutes(context);
  registerApplicationLinkRoutes(context);
  registerSsoRoutes(context);
  registerNasRoutes(context);
  registerNasVaultRoutes(context);
  registerOnboardingRoutes(context);
  registerAccessTokenRoutes(context);
  registerIconRoutes(context, iconStorage);
  registerDestinationRoutes(context, iconStorage);
  registerRoutePlanner(app, db, config.PUBLIC_ORIGIN, authenticate);
  registerMailboxAdminRoutes(context);
  registerMailRoutes(context);
  registerNotificationRoutes(context);
  app.doc31("/api/openapi.json", {
    openapi: "3.1.0",
    info: { title: "HsuLab Portal API", version: "1.0.0" },
  });
  registerGateway(app, config, db);
  app.onError(
    () =>
      new Response(JSON.stringify({ error: "internal_error" }), {
        status: 500,
        headers: { "content-type": "application/json" },
      }),
  );
  return app;
}
