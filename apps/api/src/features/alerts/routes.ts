import { createHash, timingSafeEqual } from "node:crypto";
import { createRoute, z } from "@hono/zod-openapi";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import { receiveAlerts } from "./receive.ts";
import { webhookSchema } from "./webhook.ts";

export const ALERTS_PATH = "/api/v1/internal/alerts";

const digest = (value: string) => createHash("sha256").update(value).digest();

const resultSchema = z
  .object({ received: z.number().int(), ignored: z.number().int(), notified: z.number().int() })
  .openapi("AlertWebhookResult");

/**
 * Alertmanager's webhook receiver (系統告警). Its own bearer secret, accepted on this path
 * only; the payload is parsed after authentication, so an unauthenticated caller learns
 * nothing about the format.
 */
export function registerAlertRoutes({ app, db, config }: RouteContext) {
  app.openapi(
    createRoute({
      method: "post",
      path: ALERTS_PATH,
      description:
        "Alertmanager webhook (version 4). Requires `Authorization: Bearer ALERTMANAGER_WEBHOOK_TOKEN`; 404 when no token is configured. Firing and resolved warning/critical alerts become 系統告警 notifications for administrators, once per transition.",
      responses: {
        200: json(resultSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        404: json(errorSchema),
        413: json(errorSchema),
      },
    }),
    async (c) => {
      const token = config.ALERTMANAGER_WEBHOOK_TOKEN;
      if (!token) return c.json({ error: "not_found" }, 404);
      const header = c.req.header("authorization") ?? "";
      if (!header.startsWith("Bearer ") || !timingSafeEqual(digest(header.slice(7)), digest(token)))
        return c.json({ error: "unauthorized" }, 401);
      if (!(c.req.header("content-type") ?? "").toLowerCase().startsWith("application/json"))
        return c.json({ error: "invalid_payload" }, 400);
      let body: unknown;
      try {
        body = await c.req.json();
      } catch {
        return c.json({ error: "invalid_payload" }, 400);
      }
      const payload = webhookSchema.safeParse(body);
      if (!payload.success) return c.json({ error: "invalid_payload" }, 400);
      return c.json(await receiveAlerts(db, payload.data), 200);
    },
  );
}
