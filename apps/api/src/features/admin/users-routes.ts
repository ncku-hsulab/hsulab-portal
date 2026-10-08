import { createRoute, z } from "@hono/zod-openapi";
import { getCookie } from "hono/cookie";
import { isTransactionWriteConflict } from "../../lib/db.ts";
import {
  createUserSchema,
  errorSchema,
  updateUserSchema,
  userPageSchema,
  userSchema,
} from "../../http/contracts.ts";
import {
  hasAdminRole,
  normalizedIdentity,
  removesActiveAdmin,
  sessionCookieName,
} from "../../lib/security.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";

/** Central accounts: list, create and change status or roles. */
export function registerAdminUserRoutes({ app, db, config, authenticate }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users",
      request: {
        query: z.object({
          query: z.string().trim().max(100).optional(),
          before: z.uuid().optional(),
        }),
      },
      responses: {
        200: json(userPageSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { query, before } = c.req.valid("query");
      if (before && !(await db.user.findUnique({ where: { id: before }, select: { id: true } })))
        return c.json({ error: "invalid_cursor" }, 400);
      const users = await db.user.findMany({
        ...(query
          ? {
              where: {
                OR: [
                  { displayName: { contains: query, mode: "insensitive" } },
                  { username: { contains: query, mode: "insensitive" } },
                  { email: { contains: query, mode: "insensitive" } },
                ],
              },
            }
          : {}),
        include: { roles: { include: { role: true } } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 51,
        ...(before ? { cursor: { id: before }, skip: 1 } : {}),
      });
      return c.json(
        {
          items: users.slice(0, 50).map((user) => ({
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            roles: user.roles.map((row) => row.role.key),
          })),
          nextCursor: users.length > 50 ? users[49]!.id : null,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(userSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const user = await db.user.findUnique({
        where: { id: c.req.valid("param").id },
        include: { roles: { include: { role: true } } },
      });
      if (!user) return c.json({ error: "not_found" }, 404);
      return c.json(
        {
          id: user.id,
          username: user.username,
          email: user.email,
          displayName: user.displayName,
          status: user.status,
          roles: user.roles.map((row) => row.role.key),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users",
      request: { body: json(createUserSchema) },
      responses: {
        201: json(userSchema),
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
      const username = normalizedIdentity(input.username);
      const email = normalizedIdentity(input.email);
      let created;
      try {
        created = await db.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              username,
              email,
              displayName: input.displayName,
              roles: { create: input.roles.map((key) => ({ role: { connect: { key } } })) },
            },
            include: { roles: { include: { role: true } } },
          });
          await tx.auditEvent.create({
            data: {
              actorId: auth.user.id,
              action: "user.create",
              targetType: "user",
              targetId: user.id,
              outcome: "success",
              detail: { roles: input.roles },
            },
          });
          return user;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "identity_exists" }, 409);
        throw error;
      }
      return c.json(
        {
          id: created.id,
          username: created.username,
          email: created.email,
          displayName: created.displayName,
          status: created.status,
          roles: created.roles.map((row) => row.role.key),
        },
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/users/{id}",
      request: { params: z.object({ id: z.uuid() }), body: json(updateUserSchema) },
      responses: {
        200: json(userSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const id = c.req.valid("param").id;
      const input = c.req.valid("json");
      try {
        const result = await db.$transaction(
          async (tx) => {
            const current = await tx.user.findUnique({
              where: { id },
              include: { roles: { include: { role: true } } },
            });
            if (!current) return { kind: "not_found" as const };
            if (input.status === "ACTIVE" && !current.emailVerifiedAt)
              return { kind: "email_unverified" as const };
            const oldRoles = current.roles.map((row) => row.role.key);
            if (removesActiveAdmin(current.status, oldRoles, input.status, input.roles)) {
              const activeAdmins = await tx.user.count({
                where: { status: "ACTIVE", roles: { some: { role: { key: "admin" } } } },
              });
              if (activeAdmins <= 1) return { kind: "last_admin" as const };
            }
            const updated = await tx.user.update({
              where: { id },
              data: {
                ...(input.status ? { status: input.status } : {}),
                ...(input.roles
                  ? {
                      roles: {
                        deleteMany: {},
                        create: input.roles.map((key) => ({ role: { connect: { key } } })),
                      },
                    }
                  : {}),
              },
              include: { roles: { include: { role: true } } },
            });
            await tx.session.updateMany({
              where: { userId: id, revokedAt: null },
              data: { revokedAt: new Date() },
            });
            await tx.auditEvent.create({
              data: {
                actorId: auth.user.id,
                action: "user.update",
                targetType: "user",
                targetId: id,
                outcome: "success",
                detail: {
                  oldStatus: current.status,
                  newStatus: updated.status,
                  oldRoles,
                  newRoles: updated.roles.map((row) => row.role.key),
                },
              },
            });
            return { kind: "updated" as const, user: updated };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        if (result.kind === "not_found") return c.json({ error: "not_found" }, 404);
        if (result.kind === "email_unverified") return c.json({ error: "email_unverified" }, 400);
        if (result.kind === "last_admin") return c.json({ error: "last_admin" }, 409);
        const user = result.user;
        return c.json(
          {
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            roles: user.roles.map((row) => row.role.key),
          },
          200,
        );
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ error: "concurrent_change" }, 409);
        throw error;
      }
    },
  );
}
