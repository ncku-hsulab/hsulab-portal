import { randomBytes } from "node:crypto";
import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { accountRolesChanged } from "../notifications/catalog.ts";
import { notify } from "../notifications/notify.ts";
import {
  roleDeletionSchema,
  roleDetailSchema,
  roleInputSchema,
  roleMemberInputSchema,
  rolesSchema,
} from "./contracts.ts";

/**
 * 系統設定 › 角色 (2026-12-04): administrators create team roles (e.g. 影像組), put people in
 * them and delete them. A team role can own apps (負責人) and limit who may sign in to a route.
 * `member`, `admin` and `website:*` are fixed system roles: listed, never renamed, given members
 * here or deleted (people's system roles are set on their account). Deleting a team role is
 * never refused; GET …/deletion lists what it takes with it first.
 */
export function registerRoleRoutes({ app, db, authenticateRequest }: RouteContext): void {
  async function admin(c: Parameters<RouteContext["authenticateRequest"]>[0]) {
    const auth = await authenticateRequest(c);
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!hasAdminRole(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  const roleView = (role: {
    id: string;
    key: string;
    label: string;
    team: boolean;
    _count: { users: number; ownedApps: number };
  }) => ({
    id: role.id,
    key: role.key,
    name: role.label,
    team: role.team,
    members: role._count.users,
    apps: role._count.ownedApps,
  });
  const counts = { _count: { select: { users: true, ownedApps: true } } } as const;

  /** A team role by id, or why not (404 missing, 409 a system role). */
  async function teamRole(id: string) {
    const role = await db.role.findUnique({ where: { id }, select: { id: true, team: true } });
    if (!role) return "not_found" as const;
    if (!role.team) return "system_role" as const;
    return role;
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/roles",
      description: "Team roles (newest first), then the fixed system roles.",
      responses: { 200: json(rolesSchema), 401: json(errorSchema), 403: json(errorSchema) },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const roles = await db.role.findMany({
        orderBy: [{ team: "desc" }, { createdAt: "desc" }, { key: "asc" }],
        select: { id: true, key: true, label: true, team: true, ...counts },
      });
      return c.json({ roles: roles.map(roleView) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/roles",
      description:
        "Creates a team role. Its key is generated (`team:` and 8 hex digits) and never changes; the name may.",
      request: { body: json(roleInputSchema) },
      responses: {
        201: json(rolesSchema.shape.roles.element),
        401: json(errorSchema),
        403: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { name } = c.req.valid("json");
      const created = await db.$transaction(async (tx) => {
        if (await tx.role.findFirst({ where: { label: name }, select: { id: true } })) return null;
        const role = await tx.role.create({
          data: { key: `team:${randomBytes(4).toString("hex")}`, label: name, team: true },
          select: { id: true, key: true, label: true, team: true, ...counts },
        });
        await tx.auditEvent.create({
          data: {
            actorId: result.auth.user.id,
            action: "role.create",
            targetType: "role",
            targetId: role.id,
            outcome: "success",
            detail: { key: role.key, name },
          },
        });
        return role;
      });
      if (!created) return c.json({ error: "name_taken" }, 409);
      return c.json(roleView(created), 201);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/roles/{id}",
      description: "A role with its members and the apps it owns.",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(roleDetailSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const role = await db.role.findUnique({
        where: { id: c.req.valid("param").id },
        select: {
          id: true,
          key: true,
          label: true,
          team: true,
          ...counts,
          users: {
            select: {
              user: { select: { id: true, displayName: true, username: true, status: true } },
            },
          },
          ownedApps: { select: { id: true, name: true }, orderBy: { name: "asc" } },
        },
      });
      if (!role) return c.json({ error: "not_found" }, 404);
      return c.json(
        {
          ...roleView(role),
          people: role.users
            .map(({ user }) => ({
              id: user.id,
              name: user.displayName,
              username: user.username,
              status: user.status,
            }))
            .sort((a, b) => a.name.localeCompare(b.name, "zh-Hant")),
          ownedApps: role.ownedApps,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/roles/{id}",
      description: "Renames a team role (its key stays).",
      request: { params: z.object({ id: z.uuid() }), body: json(roleInputSchema) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const { name } = c.req.valid("json");
      const role = await teamRole(id);
      if (role === "not_found") return c.json({ error: role }, 404);
      if (role === "system_role") return c.json({ error: role }, 409);
      const taken = await db.role.findFirst({
        where: { label: name, id: { not: id } },
        select: { id: true },
      });
      if (taken) return c.json({ error: "name_taken" }, 409);
      await db.$transaction([
        db.role.update({ where: { id }, data: { label: name } }),
        db.auditEvent.create({
          data: {
            actorId: result.auth.user.id,
            action: "role.update",
            targetType: "role",
            targetId: id,
            outcome: "success",
            detail: { name },
          },
        }),
      ]);
      return c.json({ ok: true as const }, 200);
    },
  );

  /** Adds or removes one member of a team role; the person hears about it. */
  async function setMember(
    actorId: string,
    roleId: string,
    userId: string,
    member: boolean,
  ): Promise<"not_found" | "system_role" | "unknown_person" | "ok"> {
    const role = await teamRole(roleId);
    if (typeof role === "string") return role;
    return db.$transaction(async (tx) => {
      const person = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
      if (!person) return "unknown_person";
      const link = { userId_roleId: { userId, roleId } };
      const had = Boolean(await tx.userRole.findUnique({ where: link }));
      if (had === member) return "ok";
      if (member) await tx.userRole.create({ data: { userId, roleId } });
      else await tx.userRole.delete({ where: link });
      const { label } = await tx.role.findUniqueOrThrow({
        where: { id: roleId },
        select: { label: true },
      });
      await tx.auditEvent.create({
        data: {
          actorId,
          action: member ? "role.member_add" : "role.member_remove",
          targetType: "role",
          targetId: roleId,
          outcome: "success",
          detail: { userId },
        },
      });
      const now = Date.now();
      await notify(tx, accountRolesChanged, {
        recipients: [userId],
        subject: { type: "user", id: userId },
        actorId,
        data: member ? { added: [label], removed: [] } : { added: [], removed: [label] },
        dedupeKey: `account.roles_changed:${userId}:${roleId}:${now}`,
      });
      return "ok";
    });
  }

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/roles/{id}/members",
      description:
        "Puts a person in a team role. Takes effect on their next request: apps the role owns, routes limited to it.",
      request: { params: z.object({ id: z.uuid() }), body: json(roleMemberInputSchema) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const outcome = await setMember(
        result.auth.user.id,
        c.req.valid("param").id,
        c.req.valid("json").userId,
        true,
      );
      if (outcome === "ok") return c.json({ ok: true as const }, 200);
      if (outcome === "not_found") return c.json({ error: outcome }, 404);
      if (outcome === "system_role") return c.json({ error: outcome }, 409);
      return c.json({ error: outcome }, 400);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/api/v1/admin/roles/{id}/members/{userId}",
      description: "Takes a person out of a team role; managing its apps ends at once.",
      request: { params: z.object({ id: z.uuid(), userId: z.uuid() }) },
      responses: {
        200: json(okSchema),
        400: json(errorSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id, userId } = c.req.valid("param");
      const outcome = await setMember(result.auth.user.id, id, userId, false);
      if (outcome === "ok") return c.json({ ok: true as const }, 200);
      if (outcome === "not_found") return c.json({ error: outcome }, 404);
      if (outcome === "system_role") return c.json({ error: outcome }, 409);
      return c.json({ error: outcome }, 400);
    },
  );

  /** What deleting a team role takes with it. */
  async function deletion(id: string) {
    const role = await db.role.findUnique({
      where: { id },
      select: {
        id: true,
        team: true,
        label: true,
        _count: { select: { users: true } },
        ownedApps: { select: { id: true, name: true }, orderBy: { name: "asc" } },
        appRules: { select: { application: { select: { id: true, name: true } } } },
        directoryRules: { select: { application: { select: { id: true, name: true } } } },
        mailboxRules: { select: { mailbox: { select: { id: true, label: true } } } },
        linkRules: { select: { link: { select: { id: true, label: true } } } },
      },
    });
    if (!role) return null;
    return {
      team: role.team,
      name: role.label,
      members: role._count.users,
      ownedApps: role.ownedApps,
      accessApps: role.appRules.map((rule) => rule.application),
      directoryApps: role.directoryRules.map((rule) => rule.application),
      mailboxes: role.mailboxRules.map((rule) => ({
        id: rule.mailbox.id,
        name: rule.mailbox.label,
      })),
      links: role.linkRules.map((rule) => ({ id: rule.link.id, name: rule.link.label })),
    };
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/roles/{id}/deletion",
      description:
        "What deleting a team role changes: its members lose it; apps it owns become administrator-managed; it leaves the access, directory, mailbox and link rules that name it (a route limited to it alone then admits no members until roles are chosen again).",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(roleDeletionSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const impact = await deletion(c.req.valid("param").id);
      if (!impact) return c.json({ error: "not_found" }, 404);
      if (!impact.team) return c.json({ error: "system_role" }, 409);
      const { team: _team, ...rest } = impact;
      return c.json(rest, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/roles/{id}/delete",
      description:
        "Deletes a team role, as GET …/deletion describes. Never refused for what uses it; system roles cannot be deleted.",
      request: { params: z.object({ id: z.uuid() }) },
      responses: {
        200: json(okSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
        409: json(errorSchema),
      },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const impact = await deletion(id);
      if (!impact) return c.json({ error: "not_found" }, 404);
      if (!impact.team) return c.json({ error: "system_role" }, 409);
      await db.$transaction(async (tx) => {
        const holders = await tx.userRole.findMany({
          where: { roleId: id },
          select: { userId: true },
        });
        await tx.role.delete({ where: { id } });
        await tx.auditEvent.create({
          data: {
            actorId: result.auth.user.id,
            action: "role.delete",
            targetType: "role",
            targetId: id,
            outcome: "success",
            detail: {
              name: impact.name,
              members: impact.members,
              ownedApps: impact.ownedApps.map((item) => item.id),
              accessApps: impact.accessApps.map((item) => item.id),
            },
          },
        });
        const now = Date.now();
        for (const { userId } of holders)
          await notify(tx, accountRolesChanged, {
            recipients: [userId],
            subject: { type: "user", id: userId },
            actorId: result.auth.user.id,
            data: { added: [], removed: [impact.name] },
            dedupeKey: `account.roles_changed:${userId}:${id}:${now}`,
          });
      });
      return c.json({ ok: true as const }, 200);
    },
  );
}
