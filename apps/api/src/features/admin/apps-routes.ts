import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import {
  adminAppSchema,
  appSchema,
  createAppSchema,
  errorSchema,
  okSchema,
} from "../../http/contracts.ts";
import { hasAdminRole, sessionCookieName } from "../../lib/security.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";

/** The app directory: list, create drafts and enable. */
export function registerAdminAppRoutes({ app, db, config, authenticate }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps",
      request: { body: json(createAppSchema) },
      responses: {
        201: json(appSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const input = c.req.valid("json");
      const parsedUrl = new URL(input.url);
      if (
        !["https:", "http:"].includes(parsedUrl.protocol) ||
        (parsedUrl.protocol === "http:" &&
          !["127.0.0.1", "localhost"].includes(parsedUrl.hostname)) ||
        parsedUrl.username ||
        parsedUrl.password ||
        parsedUrl.search ||
        parsedUrl.hash
      )
        return c.json({ error: "invalid_application_url" }, 400);
      if ((input.type === "OIDC") !== Boolean(input.oidcClientId))
        return c.json({ error: "oidc_client_required_or_unexpected" }, 400);
      let createdApp;
      try {
        createdApp = await db.$transaction(async (tx) => {
          const created = await tx.application.create({
            data: {
              slug: input.slug,
              name: input.name,
              description: input.description,
              category: input.category,
              type: input.type,
              url: input.url,
              oidcClientId: input.oidcClientId ?? null,
              roles: { create: input.roles.map((key) => ({ role: { connect: { key } } })) },
            },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "application.create",
              targetType: "application",
              targetId: created.id,
              outcome: "success",
            },
          });
          return created;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "application_exists" }, 409);
        throw error;
      }
      return c.json(
        {
          id: createdApp.id,
          slug: createdApp.slug,
          name: createdApp.name,
          description: createdApp.description,
          category: createdApp.category,
          type: createdApp.type,
          url: createdApp.url,
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/apps",
      responses: {
        200: json(z.array(adminAppSchema)),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const apps = await db.application.findMany({
        orderBy: [{ category: "asc" }, { name: "asc" }],
      });
      return c.json(
        apps.map(
          ({
            id,
            slug,
            name,
            description,
            category,
            type,
            url,
            enabled,
            listed,
            oidcClientId,
          }) => ({
            id,
            slug,
            name,
            description,
            category,
            type,
            url,
            enabled,
            listed,
            oidcClientId,
          }),
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/enable",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const record = await db.application.findUnique({ where: { id: c.req.valid("param").id } });
      if (!record) return c.json({ error: "not_found" }, 404);
      if (record.type === "OIDC") {
        const clients: unknown = config.OIDC_CLIENTS_JSON
          ? JSON.parse(config.OIDC_CLIENTS_JSON)
          : null;
        const parsed = z.array(z.object({ client_id: z.string() })).safeParse(clients);
        if (
          !parsed.success ||
          !parsed.data.some((client) => client.client_id === record.oidcClientId)
        )
          return c.json({ error: "oidc_client_not_configured" }, 400);
      } else if (record.type === "SAML") {
        const providers: unknown = config.SAML_SP_JSON ? JSON.parse(config.SAML_SP_JSON) : null;
        const parsed = z.array(z.object({ slug: z.string() })).safeParse(providers);
        if (
          !config.SAML_ISSUER ||
          !parsed.success ||
          !parsed.data.some((provider) => provider.slug === record.slug)
        )
          return c.json({ error: "saml_sp_not_configured" }, 400);
      } else if (record.type === "FORWARD_AUTH") {
        if (!config.FORWARD_AUTH_SECRET || !config.GATEWAY_TOKEN_KEY)
          return c.json({ error: "gateway_not_configured" }, 400);
      } else if (record.type !== "BOOKMARK")
        return c.json({ error: "protocol_not_configured" }, 400);
      await db.$transaction(async (tx) => {
        await tx.application.update({ where: { id: record.id }, data: { enabled: true } });
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.enable",
            targetType: "application",
            targetId: record.id,
            outcome: "success",
          },
        });
      });
      return c.json({ ok: true as const }, 200);
    },
  );
}
