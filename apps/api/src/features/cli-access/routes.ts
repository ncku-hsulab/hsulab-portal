import { createRoute, z } from "@hono/zod-openapi";
import { json, type RouteContext } from "../../http/context.ts";
import { CLI_CLIENT_ID, portalResource, websiteResource } from "./client.ts";

const cliConfigSchema = z
  .object({
    issuer: z.url().nullable(),
    clientId: z.literal(CLI_CLIENT_ID),
    portalResource: z.url(),
    websiteResource: z.url().nullable(),
    websiteApiBase: z.url().nullable(),
  })
  .openapi("CliConfig");

/**
 * Everything the `hsulab` CLI needs from just the Portal URL; endpoints come from the
 * issuer's standard OpenID discovery document.
 */
export function registerCliConfigRoutes({ app, config }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/cli/config",
      description:
        "Public CLI bootstrap: OIDC issuer, the built-in client ID and the resource indicators to request.",
      responses: { 200: json(cliConfigSchema) },
    }),
    (c) => {
      const website = websiteResource(config);
      const body: z.infer<typeof cliConfigSchema> = {
        // Verbatim: it must equal the discovery document's `issuer`.
        issuer: config.OIDC_ISSUER ?? null,
        clientId: CLI_CLIENT_ID,
        portalResource: portalResource(config),
        websiteResource: website,
        websiteApiBase: website ? `${website}/v1` : null,
      };
      return c.json(body, 200);
    },
  );
}
