import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { appSchema, errorSchema } from "../../http/contracts.ts";
import { sessionCookieName } from "../../lib/security.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";

/** Apps the signed-in person may open. */
export function registerDirectoryRoutes({ app, db, config, authenticate }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/apps",
      responses: { 200: json(z.array(appSchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const apps = await db.application.findMany({
        where: {
          enabled: true,
          listed: true,
          roles: { some: { role: { key: { in: auth.roles } } } },
        },
        orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      });
      return c.json(
        apps.map(({ id, slug, name, description, category, type, url }) => ({
          id,
          slug,
          name,
          description,
          category,
          type,
          url,
        })),
        200,
      );
    },
  );
}
