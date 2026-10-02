import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { errorSchema, identitySchema, okSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import { isRecentSignIn, sessionCookieName } from "../../lib/security.ts";
import { providerEnum, providerKeys } from "../auth/oauth.ts";

const keyOf = { GITHUB: "github", DISCORD: "discord" } as const;

/** The signed-in person's linked GitHub / Discord accounts. Linking starts in the OAuth routes. */
export function registerAccountIdentityRoutes({
  app,
  db,
  config,
  authenticate,
}: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/identities",
      responses: { 200: json(z.array(identitySchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const identities = await db.externalIdentity.findMany({
        where: { userId: auth.user.id },
        orderBy: { provider: "asc" },
      });
      return c.json(
        identities.map((identity) => ({
          provider: keyOf[identity.provider],
          username: identity.username,
          createdAt: identity.createdAt.toISOString(),
          lastUsedAt: identity.lastUsedAt?.toISOString() ?? null,
        })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/identities/{provider}/unlink",
      request: { params: z.object({ provider: z.enum(providerKeys) }) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!isRecentSignIn(auth.verifiedAt)) return c.json({ error: "recent_login_required" }, 403);
      const { provider } = c.req.valid("param");
      const removed = await db.$transaction(async (tx) => {
        const identity = await tx.externalIdentity.findUnique({
          where: { userId_provider: { userId: auth.user.id, provider: providerEnum[provider] } },
        });
        if (!identity) return false;
        await tx.externalIdentity.delete({ where: { id: identity.id } });
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "identity.unlink",
            targetType: "identity",
            targetId: `${provider}:${identity.providerUserId}`,
            outcome: "success",
          },
        });
        return true;
      });
      return removed ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );
}
