import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { publishDeletion, stillServed } from "../app-routes/removals.ts";
import { deleteApplicationRecord } from "../app-routes/sso-link.ts";
import { routeHost, routeSuffixes } from "../app-routes/suffixes.ts";
import { canUseLabServices, isReservedApp, requireAppAccess } from "./app-access.ts";

const idParam = z.object({ id: z.uuid() });

export const appDeletionSchema = z
  .object({
    app: z.object({
      id: z.uuid(),
      slug: z.string(),
      name: z.string(),
      type: z.enum(["BOOKMARK", "OIDC", "SAML", "FORWARD_AUTH"]),
    }),
    /** The app route that owns this entry; it is deleted too and removed from the gateway. */
    route: z
      .object({
        id: z.uuid(),
        hostname: z.string(),
        /** The gateway serves it now; deleting removes it there at once. */
        served: z.boolean(),
      })
      .nullable(),
    /** The route's linked sign-in app: it stays, as its own entry. */
    linkedSignIn: z.object({ id: z.uuid(), slug: z.string(), name: z.string() }).nullable(),
    /** A route that signs people in with this app: the route stays, unlinked. */
    signInFor: z.object({ id: z.uuid(), hostname: z.string() }).nullable(),
    /** OIDC/SAML settings and credentials that are deleted; signing in through it stops. */
    sso: z.object({ protocol: z.enum(["OIDC", "SAML"]) }).nullable(),
    /** Extra addresses, role grants, directory roles and personal preferences that go with it. */
    links: z.number().int(),
    accessRoles: z.number().int(),
    directoryRoles: z.number().int(),
    preferences: z.number().int(),
    icon: z.boolean(),
  })
  .openapi("AppDeletion");

export const appDeletedSchema = z
  .object({
    ok: z.literal(true),
    /** Gateway configuration that removed the app's route; null without a served route. */
    gatewayVersion: z.number().int().nullable(),
    /** The gateway still serves the route (publishing failed); retried within 30 s. */
    removalPending: z.boolean(),
  })
  .openapi("AppDeleted");

const include = {
  appRoute: true,
  ssoRoute: true,
  sso: { select: { applicationId: true } },
  _count: { select: { links: true, roles: true, directoryRoles: true, preferences: true } },
} as const;

/**
 * Deleting an app from 應用目錄 (and `hsulab app delete`): first the impact, then the deletion.
 * A route-backed app takes its route with it, and the route's removal is published at once.
 * Deployment-configured first-party apps (NAS, Portal, configured clients) are refused.
 */
export function registerAppDeletionRoutes({ app, db, config, authenticateRequest }: RouteContext) {
  const suffixes = routeSuffixes(config);

  async function load(c: Parameters<typeof authenticateRequest>[0], id: string) {
    const auth = await authenticateRequest(c);
    if (!auth) return { error: "unauthorized", status: 401 } as const;
    if (!canUseLabServices(auth)) return { error: "forbidden", status: 403 } as const;
    const record = await requireAppAccess(db, config, auth, id, include);
    if (!record) return { error: "not_found", status: 404 } as const;
    if (isReservedApp(config, record)) return { error: "reserved_app", status: 409 } as const;
    return { auth, record } as const;
  }

  const hostOf = (route: { hostnameLabel: string; ingress: "INTERNAL" | "WAN" }) =>
    suffixes ? routeHost(suffixes, route.hostnameLabel, route.ingress) : route.hostnameLabel;

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/apps/{id}/deletion",
      description: "What deleting this app removes and what stays. Nothing changes.",
      request: { params: idParam },
      responses: {
        200: json(appDeletionSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const loaded = await load(c, c.req.valid("param").id);
      if ("error" in loaded) return c.json({ error: loaded.error }, loaded.status);
      const { record } = loaded;
      const route = record.appRoute;
      const linked = route?.ssoApplicationId
        ? await db.application.findUnique({
            where: { id: route.ssoApplicationId },
            select: { id: true, slug: true, name: true },
          })
        : null;
      return c.json(
        {
          app: { id: record.id, slug: record.slug, name: record.name, type: record.type },
          route: route
            ? { id: route.id, hostname: hostOf(route), served: await stillServed(db, route.id) }
            : null,
          linkedSignIn: linked,
          signInFor: record.ssoRoute
            ? { id: record.ssoRoute.id, hostname: hostOf(record.ssoRoute) }
            : null,
          sso:
            record.sso && (record.type === "OIDC" || record.type === "SAML")
              ? { protocol: record.type }
              : null,
          links: record._count.links,
          accessRoles: record._count.roles,
          directoryRoles: record._count.directoryRoles,
          preferences: record._count.preferences,
          icon: record.iconId !== null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/apps/{id}/delete",
      description:
        "Deletes the app with everything GET …/deletion lists. A route-backed app's route is deleted too and its removal is published at once (only that removal).",
      request: { params: idParam },
      responses: {
        200: json(appDeletedSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const loaded = await load(c, c.req.valid("param").id);
      if ("error" in loaded) return c.json({ error: loaded.error }, loaded.status);
      const { auth, record } = loaded;
      const routeId = await db.$transaction(async (tx) => {
        const current = await tx.application.findUnique({
          where: { id: record.id },
          include: { appRoute: true },
        });
        if (!current) return undefined;
        const route = current.appRoute;
        if (route) {
          await tx.appRoute.delete({ where: { id: route.id } });
          // The owner is kept so the owner can still publish the removal (see pendingChangeOwners).
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "app_route.delete",
              targetType: "app_route",
              targetId: route.id,
              outcome: "success",
              detail: {
                hostname: route.hostnameLabel,
                ownerId: current.ownerId,
                withApplication: current.id,
                ...(route.leaseKind ? { lease: route.leaseKind } : {}),
              },
            },
          });
        }
        // A route signing in with this app keeps working without it (the link is set null).
        await deleteApplicationRecord(tx, current);
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "application.delete",
            targetType: "application",
            targetId: current.id,
            outcome: "success",
            detail: {
              slug: current.slug,
              name: current.name,
              ...(route ? { routeId: route.id } : {}),
            },
          },
        });
        return route?.id ?? null;
      });
      if (routeId === undefined) return c.json({ error: "not_found" }, 404);
      const published = routeId
        ? await publishDeletion(db, config, routeId, auth.user.id)
        : { gatewayVersion: null, removalPending: false };
      return c.json({ ok: true as const, ...published }, 200);
    },
  );
}
