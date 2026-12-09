import { createRoute, z } from "@hono/zod-openapi";
import { isTransactionWriteConflict } from "../../lib/db.ts";
import {
  createUserSchema,
  errorSchema,
  updateUserSchema,
  userPageSchema,
  userSchema,
  okSchema,
} from "../../http/contracts.ts";
import {
  hasAdminRole,
  normalizedIdentity,
  removesActiveAdmin,
  effectiveRoles,
} from "../../lib/security.ts";
import { activeRoster, isAdministrator, readLatestRoster } from "../../lib/admin-roster.ts";
import { Prisma } from "../../generated/prisma/client.ts";
import type { RouteContext } from "../../http/context.ts";
import { json, isRecentlyVerified } from "../../http/context.ts";
import { requestNasSync } from "../nas/sync.ts";
import { accountActivated, accountRolesChanged, userCreated } from "../notifications/catalog.ts";
import { adminRecipients, notify } from "../notifications/notify.ts";
import { registerUserDeletionRoutes } from "./user-deletion.ts";

/**
 * The fixed system roles a person holds, as the administrator rule sees them: `admin` comes from
 * the roster once it exists, never from a stored role row (team roles are managed under 角色).
 */
const systemRoleKeys = (person: {
  id: string;
  kind: string;
  status: string;
  roles: readonly { role: { key: string; team: boolean } }[];
}) =>
  effectiveRoles(
    person,
    person.roles.filter((row) => !row.role.team).map((row) => row.role.key),
  );

/** Roster-era admin changes go through the roster screen (docs/CONNECT-BRIDGE.md, 管理員). */
const ADMIN_ROSTER_REQUIRED = { error: "admin_roster_required" } as const;

/** The accounts a list filter matches; every condition must hold. */
export function userListWhere(filter: {
  query?: string | undefined;
  status?: "PENDING" | "ACTIVE" | "DISABLED" | undefined;
  role?: string | undefined;
  passkey?: "yes" | "no" | undefined;
}): Prisma.UserWhereInput {
  const and: Prisma.UserWhereInput[] = [];
  if (filter.query)
    and.push({
      OR: [
        { displayName: { contains: filter.query, mode: "insensitive" } },
        { username: { contains: filter.query, mode: "insensitive" } },
        { email: { contains: filter.query, mode: "insensitive" } },
      ],
    });
  if (filter.status) and.push({ status: filter.status });
  const roster = activeRoster();
  // Once the roster exists, `admin` is who it names (the administrator rule), never a stored role row.
  if (filter.role === "admin" && roster)
    and.push({ id: { in: [...roster.userIds] }, kind: "PERSON", status: "ACTIVE" });
  else if (filter.role) and.push({ roles: { some: { role: { key: filter.role } } } });
  if (filter.passkey === "yes") and.push({ passkeys: { some: {} } });
  if (filter.passkey === "no") and.push({ passkeys: { none: {} } });
  return and.length ? { AND: and } : {};
}

/** A total order for each sort, so cursor pages never skip or repeat an account. */
export function userListOrder(
  sort: "newest" | "oldest" | "name",
): Prisma.UserOrderByWithRelationInput[] {
  if (sort === "name") return [{ displayName: "asc" }, { id: "asc" }];
  if (sort === "oldest") return [{ createdAt: "asc" }, { id: "asc" }];
  return [{ createdAt: "desc" }, { id: "desc" }];
}

/** Central accounts: list, create and change status or roles. */
export function registerAdminUserRoutes(context: RouteContext): void {
  const { app, db, config, mailer, authenticateRequest } = context;
  registerUserDeletionRoutes(context);
  async function invite(actorId: string, user: { id: string; email: string; username: string }) {
    const allowed = await db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`user-invite:${user.id}`}, 0))::text`;
      if (
        await tx.auditEvent.count({
          where: {
            action: "user.invite",
            targetId: user.id,
            createdAt: { gt: new Date(Date.now() - 60_000) },
          },
        })
      )
        return false;
      if (
        (await tx.auditEvent.count({
          where: {
            action: "user.invite",
            targetId: user.id,
            createdAt: { gt: new Date(Date.now() - 86_400_000) },
          },
        })) >= 10
      )
        return false;
      await tx.auditEvent.create({
        data: {
          actorId,
          action: "user.invite",
          targetType: "user",
          targetId: user.id,
          outcome: "requested",
        },
      });
      return true;
    });
    if (!allowed) return "limited" as const;
    let outcome: "accepted" | "failed" = "accepted";
    try {
      await mailer.sendNotice(
        user.email,
        "HsuLab 帳號啟用通知",
        `您的 HsuLab 帳號已建立。\n使用者名稱：${user.username}\n請前往 ${new URL("/login", config.PUBLIC_ORIGIN).href}，輸入使用者名稱或 Email 索取一次性登入驗證碼，完成信箱驗證後啟用帳號。\n若無法收到驗證碼，請聯絡 contact@hsulab.net。`,
      );
    } catch {
      outcome = "failed";
    }
    await db.auditEvent.create({
      data: {
        actorId,
        action: "user.invite.result",
        targetType: "user",
        targetId: user.id,
        outcome,
      },
    });
    return outcome;
  }
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users/{id}/invitation",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        429: json(errorSchema),
        503: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const user = await db.user.findUnique({ where: { id: c.req.valid("param").id } });
      if (!user) return c.json({ error: "not_found" }, 404);
      if (user.status !== "PENDING") return c.json({ error: "account_not_pending" }, 400);
      const result = await invite(auth.user.id, user);
      if (result === "limited") return c.json({ error: "rate_limited" }, 429);
      if (result === "failed") return c.json({ error: "invitation_delivery_failed" }, 503);
      return c.json({ ok: true as const }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users",
      description:
        "Accounts, 50 per page. Filters combine; `total` counts every matching account. With `sort=name` or `oldest` the cursor still pages through the same order.",
      request: {
        query: z.object({
          query: z.string().trim().max(100).optional(),
          before: z.uuid().optional(),
          status: z.enum(["PENDING", "ACTIVE", "DISABLED"]).optional(),
          role: z
            .string()
            .regex(/^[a-z][a-z0-9:_-]{0,39}$/)
            .optional(),
          passkey: z.enum(["yes", "no"]).optional(),
          sort: z.enum(["newest", "oldest", "name"]).default("newest"),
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
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const { query, before, status, role, passkey, sort } = c.req.valid("query");
      if (before && !(await db.user.findUnique({ where: { id: before }, select: { id: true } })))
        return c.json({ error: "invalid_cursor" }, 400);
      const where = userListWhere({ query, status, role, passkey });
      const [users, total] = await Promise.all([
        db.user.findMany({
          where,
          include: { roles: { include: { role: true } }, _count: { select: { passkeys: true } } },
          orderBy: userListOrder(sort),
          take: 51,
          ...(before ? { cursor: { id: before }, skip: 1 } : {}),
        }),
        db.user.count({ where }),
      ]);
      return c.json(
        {
          items: users.slice(0, 50).map((user) => ({
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            kind: user.kind,
            nasTier: user.nasTier,
            roles: systemRoleKeys(user),
            passkeys: user._count.passkeys,
            createdAt: user.createdAt.toISOString(),
          })),
          nextCursor: users.length > 50 ? users[49]!.id : null,
          total,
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
      const auth = await authenticateRequest(c);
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
          kind: user.kind,
          nasTier: user.nasTier,
          roles: systemRoleKeys(user),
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
        201: json(
          userSchema
            .extend({ invitation: z.enum(["accepted", "failed", "limited"]) })
            .openapi("CreatedUser"),
        ),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const input = c.req.valid("json");
      // Once the roster exists, administrators are named there, not by a role row.
      if (input.roles.includes("admin") && (await readLatestRoster(db)))
        return c.json(ADMIN_ROSTER_REQUIRED, 409);
      const username = normalizedIdentity(input.username);
      if (input.nasTier !== null && !isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" }, 403);
      const email = normalizedIdentity(input.email);
      let created;
      try {
        created = await db.$transaction(async (tx) => {
          const user = await tx.user.create({
            data: {
              username,
              email,
              displayName: input.displayName,
              nasTier: input.nasTier,
              nasAccessUpdatedAt: input.nasTier !== null ? new Date() : null,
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
          await notify(tx, userCreated, {
            recipients: await adminRecipients(tx),
            subject: { type: "user", id: user.id },
            actorId: auth.user.id,
            data: { username: user.username, displayName: user.displayName },
            dedupeKey: `membership.user_created:${user.id}`,
          });
          return user;
        });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002")
          return c.json({ error: "identity_exists" }, 409);
        throw error;
      }
      const invitation = await invite(auth.user.id, created);
      return c.json(
        {
          id: created.id,
          invitation,
          username: created.username,
          email: created.email,
          displayName: created.displayName,
          status: created.status,
          nasTier: created.nasTier,
          roles: systemRoleKeys(created),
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
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const id = c.req.valid("param").id;
      const input = c.req.valid("json");
      if (input.nasTier !== undefined && !isRecentlyVerified(auth))
        return c.json({ error: "recent_login_required" }, 403);
      try {
        const result = await db.$transaction(
          async (tx) => {
            const current = await tx.user.findUnique({
              where: { id },
              include: { roles: { include: { role: true } } },
            });
            if (!current) return { kind: "not_found" as const };
            if (input.nasTier !== undefined && input.expectedNasTier !== current.nasTier)
              return { kind: "concurrent_change" as const };
            // An automation test account is never an administrator (lib/security.ts effectiveRoles).
            if (current.kind === "AUTOMATION" && input.roles?.includes("admin"))
              return { kind: "automation_admin" as const };
            if (input.status === "ACTIVE" && !current.emailVerifiedAt)
              return { kind: "email_unverified" as const };
            if (input.status === "PENDING" && current.emailVerifiedAt)
              return { kind: "already_verified" as const };
            // Once the roster exists, the admin rule decides who is an administrator: a request
            // may not change that (it goes through the roster screen) and stored admin rows are not written.
            const roster = await readLatestRoster(tx);
            const currentKeys = current.roles.map((row) => row.role.key);
            if (
              roster &&
              input.roles &&
              input.roles.includes("admin") !== isAdministrator(current, currentKeys, roster)
            )
              return { kind: "admin_roster_required" as const };
            const storedRoles = input.roles?.filter((key) => !roster || key !== "admin");
            // Team roles are kept as they are: they are managed under 系統設定 › 角色.
            const oldRoles = systemRoleKeys(current);
            if (
              input.roles &&
              (!input.expectedRoles ||
                JSON.stringify([...oldRoles].sort()) !==
                  JSON.stringify([...input.expectedRoles].sort()))
            )
              return { kind: "concurrent_change" as const };
            if (roster) {
              // Disabling the last administrator of the roster would leave the lab without one.
              if (input.status === "DISABLED" && isAdministrator(current, currentKeys, roster)) {
                const others = await tx.user.count({
                  where: {
                    id: { in: [...roster.userIds].filter((other) => other !== id) },
                    status: "ACTIVE",
                    kind: "PERSON",
                  },
                });
                if (others < 1) return { kind: "last_admin" as const };
              }
            } else if (removesActiveAdmin(current.status, oldRoles, input.status, input.roles)) {
              const activeAdmins = await tx.user.count({
                where: {
                  status: "ACTIVE",
                  kind: "PERSON",
                  roles: { some: { role: { key: "admin" } } },
                },
              });
              if (activeAdmins <= 1) return { kind: "last_admin" as const };
            }
            const updated = await tx.user.update({
              where: { id },
              data: {
                ...(input.status ? { status: input.status } : {}),
                ...(input.nasTier !== undefined
                  ? { nasTier: input.nasTier, nasAccessUpdatedAt: new Date() }
                  : {}),
                ...(input.roles
                  ? {
                      roles: {
                        deleteMany: {
                          roleId: {
                            in: current.roles
                              .filter((row) => !row.role.team)
                              .map((row) => row.roleId),
                          },
                        },
                        create: (storedRoles ?? []).map((key) => ({ role: { connect: { key } } })),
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
                  newRoles: systemRoleKeys(updated),
                  oldNasTier: current.nasTier,
                  newNasTier: updated.nasTier,
                },
              },
            });
            const labels = new Map(
              [...current.roles, ...updated.roles].map((row) => [row.role.key, row.role.label]),
            );
            const newRoles = systemRoleKeys(updated);
            const added = newRoles.filter((key) => !oldRoles.includes(key));
            const removed = oldRoles.filter((key) => !newRoles.includes(key));
            const changedAt = Date.now();
            if (added.length || removed.length)
              await notify(tx, accountRolesChanged, {
                recipients: [id],
                subject: { type: "user", id },
                actorId: auth.user.id,
                data: {
                  added: added.map((key) => labels.get(key) ?? key),
                  removed: removed.map((key) => labels.get(key) ?? key),
                },
                dedupeKey: `account.roles_changed:${id}:${changedAt}`,
              });
            if (current.status === "DISABLED" && updated.status === "ACTIVE")
              await notify(tx, accountActivated, {
                recipients: [id],
                subject: { type: "user", id },
                actorId: auth.user.id,
                data: { by: "admin" },
                dedupeKey: `account.activated:${id}:${changedAt}`,
              });
            return { kind: "updated" as const, user: updated };
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        if (result.kind === "not_found") return c.json({ error: "not_found" }, 404);
        if (result.kind === "concurrent_change") return c.json({ error: "concurrent_change" }, 409);
        if (result.kind === "email_unverified") return c.json({ error: "email_unverified" }, 400);
        if (result.kind === "already_verified") return c.json({ error: "already_verified" }, 400);
        if (result.kind === "last_admin") return c.json({ error: "last_admin" }, 409);
        if (result.kind === "admin_roster_required") return c.json(ADMIN_ROSTER_REQUIRED, 409);
        if (result.kind === "automation_admin")
          return c.json({ error: "automation_admin_not_allowed" }, 409);
        const user = result.user;
        requestNasSync();
        return c.json(
          {
            id: user.id,
            username: user.username,
            email: user.email,
            displayName: user.displayName,
            status: user.status,
            kind: user.kind,
            nasTier: user.nasTier,
            roles: systemRoleKeys(user),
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
