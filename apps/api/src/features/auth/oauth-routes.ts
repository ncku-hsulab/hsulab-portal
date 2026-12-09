import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import * as oauth from "oauth4webapi";
import {
  errorSchema,
  oauthProviderSchema,
  oauthRedirectSchema,
  startOAuthSchema,
} from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { factorSetupRefusal, json } from "../../http/context.ts";
import { equalHex, sessionDigest } from "../../lib/security.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import { LIMITS } from "../../lib/api-policy.ts";
import { clientInfo } from "../../lib/device.ts";
import { overLimit, sourceKey } from "../../lib/rate-limit.ts";
import { applySignIn, prepareSignIn } from "./sign-in.ts";
import { linkedAccountChanged } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import {
  providerEnum,
  providerKeys,
  type OAuthProvider,
  type ProviderKey,
  type ProviderProfile,
} from "./oauth.ts";

const STATE_SECONDS = 600;
/** A dashboard path to return to after a re-verification: same origin, no scheme or host. */
const dashboardPath = (value: string) =>
  /^\/(?![/\\])[A-Za-z0-9/_\-.~%?=&]*$/.test(value) && value.length <= 512;
const providerParam = z.object({ provider: z.enum(providerKeys) });

/**
 * GitHub / Discord: sign in with an already linked account, or link one to the signed-in
 * account. Accounts are matched by the provider's stable ID only, never by email, and an
 * unlinked provider account can neither sign in nor create an account.
 */
export function registerOAuthRoutes(
  { app, db, config, origin, authenticateRequest, protection }: RouteContext,
  providers: Map<ProviderKey, OAuthProvider>,
): void {
  const stateCookie = origin.startsWith("https:") ? "__Secure-hsulab_oauth" : "hsulab_oauth";
  const cookiePath = "/api/v1/auth/oauth";
  const popupCookie = origin.startsWith("https:")
    ? "__Secure-hsulab_oauth_popup"
    : "hsulab_oauth_popup";
  const popupValue = (value: string | undefined) =>
    value && /^[A-Za-z0-9_-]{22,64}$/.test(value) ? value : undefined;

  /** Back to the dashboard with a result the page can show; never a JSON body. */
  const backTo = (c: Context, path: string, params: Record<string, string | undefined>) => {
    const url = new URL(path, origin);
    for (const [key, value] of Object.entries(params)) if (value) url.searchParams.set(key, value);
    return c.redirect(url.toString(), 302);
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/auth/oauth/providers",
      responses: { 200: json(z.array(oauthProviderSchema)) },
    }),
    (c) =>
      c.json(
        providerKeys.map((provider) => ({ provider, configured: providers.has(provider) })),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/auth/oauth/{provider}/start",
      request: { params: providerParam, body: json(startOAuthSchema) },
      responses: {
        200: json(oauthRedirectSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
        429: json(errorSchema),
      },
    }),
    async (c) => {
      const { provider: key } = c.req.valid("param");
      const { purpose, returnTo, popup } = c.req.valid("json");
      const provider = providers.get(key);
      if (!provider) return c.json({ error: "provider_not_configured" }, 404);
      // Each address may start a provider sign-in or link a few times a window (L2, 2026-12-09).
      const address = sourceKey(
        clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS).ipAddress,
      );
      if (await overLimit(db, LIMITS.oauthStart, address))
        return c.json({ error: "rate_limited" }, 429);

      let binding: { userId: string; sessionId: string } | null = null;
      if (purpose === "reauth") {
        // Verify the signed-in session again with a linked account (strong session step-up).
        const auth = await authenticateRequest(c);
        if (!auth || auth.via !== "cookie") return c.json({ error: "unauthorized" }, 401);
        const linked = await db.externalIdentity.count({
          where: { userId: auth.user.id, provider: providerEnum[key] },
        });
        if (!linked) return c.json({ error: "not_linked" }, 409);
        binding = { userId: auth.user.id, sessionId: auth.sessionId };
      }
      if (purpose === "link") {
        const auth = await authenticateRequest(c);
        if (!auth) return c.json({ error: "unauthorized" }, 401);
        // A new sign-in method is a factor change (2026-12-09): the same rule as adding a Passkey or an
        // authenticator. When the account already has a strong factor, the session must have verified
        // with one in the last 10 minutes; only a first run (no strong factor yet) or a recovery sign-in
        // may link without. Otherwise a mailbox alone could link its own 2FA'd account and become strong.
        const refusal = factorSetupRefusal(auth);
        if (refusal) return c.json({ error: refusal }, 403);
        const existing = await db.externalIdentity.count({
          where: { userId: auth.user.id, provider: providerEnum[key] },
        });
        if (existing) return c.json({ error: "already_linked" }, 409);
        binding = { userId: auth.user.id, sessionId: auth.sessionId };
      }

      const recent = await db.oAuthState.count({
        where: { createdAt: { gt: new Date(Date.now() - 60_000) } },
      });
      if (recent >= 300) return c.json({ error: "rate_limited" }, 429);

      const state = oauth.generateRandomState();
      const codeVerifier = oauth.generateRandomCodeVerifier();
      await db.oAuthState.create({
        data: {
          stateHash: sessionDigest(state),
          provider: providerEnum[key],
          purpose: purpose === "link" ? "LINK" : purpose === "reauth" ? "REAUTH" : "LOGIN",
          userId: binding?.userId ?? null,
          sessionId: binding?.sessionId ?? null,
          codeVerifier,
          returnTo:
            purpose === "login"
              ? (returnTo ?? null)
              : purpose === "reauth" && returnTo && dashboardPath(returnTo)
                ? returnTo
                : null,
          expiresAt: new Date(Date.now() + STATE_SECONDS * 1000),
        },
      });
      // Binds the round trip to this browser, so a forged callback cannot sign someone in.
      setCookie(c, stateCookie, state, {
        path: cookiePath,
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "Lax",
        maxAge: STATE_SECONDS,
      });
      // Only names the popup's result for its opener; the state cookie still guards the trip.
      if (popup)
        setCookie(c, popupCookie, popup, {
          path: cookiePath,
          httpOnly: true,
          secure: origin.startsWith("https:"),
          sameSite: "Lax",
          maxAge: STATE_SECONDS,
        });
      else deleteCookie(c, popupCookie, { path: cookiePath, secure: origin.startsWith("https:") });
      return c.json(
        { url: (await provider.authorizationUrl(state, codeVerifier)).toString() },
        200,
      );
    },
  );

  // Not part of the JSON API: the provider redirects the browser here.
  app.get("/api/v1/auth/oauth/:provider/callback", async (c) => {
    const key = c.req.param("provider") as ProviderKey;
    const provider = providers.get(key);
    const query = new URL(c.req.url).searchParams;
    const browserState = getCookie(c, stateCookie);
    deleteCookie(c, stateCookie, { path: cookiePath, secure: origin.startsWith("https:") });
    const popup = popupValue(getCookie(c, popupCookie));
    if (popup)
      deleteCookie(c, popupCookie, { path: cookiePath, secure: origin.startsWith("https:") });
    // A popup's landing page passes the result to its opener and closes.
    const back = (to: Context, path: string, params: Record<string, string | undefined>) =>
      backTo(to, path, { ...params, popup });
    const queryState = query.get("state");
    if (
      !provider ||
      !browserState ||
      !queryState ||
      !equalHex(sessionDigest(browserState), sessionDigest(queryState))
    )
      return back(c, "/", { oauth_error: "state", provider: key });

    const now = new Date();
    const record = await db.oAuthState.findUnique({
      where: { stateHash: sessionDigest(queryState) },
    });
    const consumed = record
      ? await db.oAuthState.updateMany({
          where: {
            id: record.id,
            provider: providerEnum[key],
            consumedAt: null,
            expiresAt: { gt: now },
          },
          data: { consumedAt: now },
        })
      : { count: 0 };
    if (!record || consumed.count !== 1)
      return back(c, "/", { oauth_error: "state", provider: key });

    const linking = record.purpose === "LINK";
    const reauth = record.purpose === "REAUTH";
    const failPath = linking ? "/security" : reauth ? (record.returnTo ?? "/") : "/";
    const failParams = (error: string) => ({
      oauth_error: error,
      provider: key,
      returnTo: linking || reauth ? undefined : (record.returnTo ?? undefined),
    });
    if (query.get("error")) return back(c, failPath, failParams("denied"));

    let profile: ProviderProfile;
    try {
      // Only the query string matters here; the path is the configured redirect URI.
      const callback = new URL(`/api/v1/auth/oauth/${key}/callback?${query}`, origin);
      profile = await provider.profileFromCallback(callback, queryState, record.codeVerifier);
    } catch {
      return back(c, failPath, failParams("provider"));
    }

    if (reauth) {
      const auth = await authenticateRequest(c);
      if (!auth || auth.user.id !== record.userId || auth.sessionId !== record.sessionId)
        return back(c, failPath, failParams("session"));
      const identity = await db.externalIdentity.findUnique({
        where: {
          provider_providerUserId: { provider: providerEnum[key], providerUserId: profile.id },
        },
        select: { id: true, userId: true },
      });
      // Only this account's own linked account, and only with two-factor on, verifies strongly.
      if (!identity || identity.userId !== auth.user.id)
        return back(c, failPath, failParams("not_linked"));
      const renewed = await db.$transaction(async (tx) => {
        await tx.externalIdentity.update({
          where: { id: identity.id },
          data: { lastUsedAt: now, username: profile.username, twoFactor: profile.twoFactor },
        });
        if (!profile.twoFactor) return false;
        const updated = await tx.session.updateMany({
          where: {
            id: auth.sessionId,
            userId: auth.user.id,
            revokedAt: null,
            expiresAt: { gt: now },
          },
          data: { verifiedAt: now, factor: "OAUTH_2FA" },
        });
        if (updated.count !== 1) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "auth.reauth",
            targetType: "session",
            targetId: auth.sessionId,
            outcome: "success",
            detail: { factor: `oauth_2fa:${key}` },
          },
        });
        return true;
      });
      if (!renewed) return back(c, failPath, failParams("two_factor_off"));
      return back(c, failPath, { reauth: key });
    }

    if (linking) {
      const auth = await authenticateRequest(c);
      if (!auth || auth.user.id !== record.userId || auth.sessionId !== record.sessionId)
        return back(c, failPath, failParams("session"));
      // The session that started it, checked again now: the same factor-change rule as at the start.
      const refusal = factorSetupRefusal(auth);
      if (refusal)
        return back(
          c,
          failPath,
          failParams(refusal === "strong_factor_required" ? "strong_factor_required" : "session"),
        );
      try {
        await db.$transaction(async (tx) => {
          const identity = await tx.externalIdentity.create({
            data: {
              userId: auth.user.id,
              provider: providerEnum[key],
              providerUserId: profile.id,
              username: profile.username,
              twoFactor: profile.twoFactor,
            },
            select: { id: true },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "identity.link",
              targetType: "identity",
              targetId: `${key}:${profile.id}`,
              outcome: "success",
            },
          });
          await notify(tx, linkedAccountChanged, {
            recipients: [auth.user.id],
            subject: { type: "identity", id: identity.id },
            data: { provider: key, change: "linked" },
            dedupeKey: `security.linked_account_changed:linked:${identity.id}`,
            originSessions: [auth.sessionId],
          });
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const taken = await db.externalIdentity.findUnique({
            where: {
              provider_providerUserId: { provider: providerEnum[key], providerUserId: profile.id },
            },
            select: { userId: true },
          });
          return back(
            c,
            failPath,
            failParams(
              taken && taken.userId !== auth.user.id ? "identity_taken" : "already_linked",
            ),
          );
        }
        throw error;
      }
      return back(c, "/security", { linked: key });
    }

    const identity = await db.externalIdentity.findUnique({
      where: {
        provider_providerUserId: { provider: providerEnum[key], providerUserId: profile.id },
      },
      include: { user: true },
    });
    if (!identity || identity.user.status !== "ACTIVE")
      return back(c, "/", failParams("not_linked"));
    const signIn = await db.$transaction(async (tx) => {
      await tx.externalIdentity.update({
        where: { id: identity.id },
        // Keep the handle and the 2FA state current; the stable ID stays the only match key.
        data: { lastUsedAt: now, username: profile.username, twoFactor: profile.twoFactor },
      });
      await tx.auditEvent.create({
        data: {
          actorId: identity.userId,
          action: `auth.${key}`,
          targetType: "user",
          targetId: identity.userId,
          outcome: "success",
        },
      });
      return prepareSignIn(tx, {
        userId: identity.userId,
        method: providerEnum[key],
        meta: clientInfo(c, config.TRUST_PROXY, config.TRUSTED_PROXY_IPS),
        returnTo: record.returnTo,
        twoFactor: profile.twoFactor,
      });
    });
    applySignIn(c, config.PUBLIC_ORIGIN, signIn);
    protection.rememberDevice(c);
    // With an authenticator, the dashboard asks for the second step before continuing.
    if (signIn.kind === "mfa")
      return back(c, "/", { mfa: "required", returnTo: record.returnTo ?? undefined });
    return back(c, "/", { signed_in: key, returnTo: record.returnTo ?? undefined });
  });
}
