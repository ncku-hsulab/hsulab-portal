import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { json, type RouteContext } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import { hasAdminRole, sessionCookieName } from "../../lib/security.ts";

const statusSchema = z
  .object({
    checkedAt: z.iso.datetime(),
    services: z.array(
      z.object({
        key: z.string(),
        label: z.string(),
        status: z.enum(["operational", "unavailable", "disabled"]),
      }),
    ),
  })
  .openapi("ServiceStatus");
const infraSchema = z
  .object({
    portalOrigin: z.url(),
    websiteOrigin: z.url(),
    tunnelName: z.string(),
    ingress: z.literal("Cloudflare Tunnel → Traefik"),
    proxyRestricted: z.boolean(),
  })
  .openapi("Infrastructure");

export function registerAdminStatusRoutes({ app, db, config, authenticate }: RouteContext) {
  async function authorized(cookie: string | undefined) {
    const auth = await authenticate(cookie);
    return auth && hasAdminRole(auth);
  }
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status",
      responses: {
        200: json(statusSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      if (!(await authorized(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)))))
        return c.json({ error: "forbidden" }, 403);
      const services: z.infer<typeof statusSchema>["services"] = [];
      const check = async (
        key: string,
        label: string,
        enabled: boolean,
        operation: () => Promise<unknown>,
      ) => {
        let status: "operational" | "unavailable" | "disabled" = "disabled";
        if (enabled)
          try {
            await operation();
            status = "operational";
          } catch {
            status = "unavailable";
          }
        services.push({ key, label, status });
      };
      await check("database", "PostgreSQL", true, () => db.$queryRaw`SELECT 1`);
      const client =
        config.S3_ACCESS_KEY_ID && config.S3_SECRET_ACCESS_KEY
          ? new S3Client({
              region: config.S3_REGION,
              ...(config.S3_ENDPOINT ? { endpoint: config.S3_ENDPOINT } : {}),
              forcePathStyle: config.S3_FORCE_PATH_STYLE,
              maxAttempts: 1,
              credentials: {
                accessKeyId: config.S3_ACCESS_KEY_ID,
                secretAccessKey: config.S3_SECRET_ACCESS_KEY,
              },
            })
          : null;
      for (const [key, label, bucket] of [
        ["icons", "應用圖示", config.S3_BUCKET],
        ["mailbox", "郵件儲存", config.S3_MAIL_BUCKET],
      ])
        await check(key!, label!, Boolean(client && bucket), async () =>
          client!.send(new HeadBucketCommand({ Bucket: bucket! }), {
            abortSignal: AbortSignal.timeout(3000),
          }),
        );
      await check(
        "email",
        "郵件發送",
        Boolean(config.MAIL_WORKER_URL || config.SMTP_URL),
        async () => {
          if (!config.MAIL_WORKER_URL) throw new Error("smtp_probe_unavailable");
          const response = await fetch(new URL("/health", config.MAIL_WORKER_URL), {
            signal: AbortSignal.timeout(3000),
            redirect: "error",
          });
          if (!response.ok) throw new Error("mail_unavailable");
          await response.body?.cancel();
        },
      );
      return c.json({ checkedAt: new Date().toISOString(), services }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/infra",
      responses: { 200: json(infraSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      if (!(await authorized(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)))))
        return c.json({ error: "forbidden" }, 403);
      return c.json(
        {
          portalOrigin: config.PUBLIC_ORIGIN,
          websiteOrigin: "https://hsulab.net",
          tunnelName: "hsulab-nas-tunnel",
          ingress: "Cloudflare Tunnel → Traefik" as const,
          proxyRestricted: config.TRUST_PROXY && config.TRUSTED_PROXY_IPS.length > 0,
        },
        200,
      );
    },
  );
}
