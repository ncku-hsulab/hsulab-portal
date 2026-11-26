import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { getCookie } from "hono/cookie";
import { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema } from "../../http/contracts.ts";
import { json, type RouteContext } from "../../http/context.ts";
import { isTransactionWriteConflict } from "../../lib/db.ts";
import { hasAdminRole, sessionCookieName } from "../../lib/security.ts";
import { mailPlacement } from "./placement.ts";
import {
  adminMailboxSchema,
  createAdminMailboxSchema,
  MAIL_DOMAIN,
  mailboxAdminOverviewSchema,
  updateAdminMailboxSchema,
  type MemberGrant,
  type RoleGrant,
} from "./admin-contracts.ts";

const idParam = z.object({ id: z.uuid() });
const errors = {
  400: json(errorSchema),
  401: json(errorSchema),
  403: json(errorSchema),
  404: json(errorSchema),
  409: json(errorSchema),
};
const include = { access: true, roleAccess: { include: { role: true } } } as const;
type MailboxRow = Prisma.MailboxGetPayload<{ include: typeof include }>;

const view = (box: MailboxRow, messages: number) =>
  adminMailboxSchema.parse({
    id: box.id,
    label: box.label,
    address: box.address,
    kind: box.kind,
    enabled: box.enabled,
    ownerId: box.ownerId,
    // A personal mailbox's only grant is its owner, shown as the owner rather than a member.
    members:
      box.kind === "personal"
        ? []
        : box.access.map(({ userId, canManage }) => ({ userId, canManage })),
    roles: box.roleAccess
      .map(({ role, canManage }) => ({ key: role.key, canManage }))
      .sort((a, b) => a.key.localeCompare(b.key)),
    messages,
    revision: box.revision,
  });

/** What makes a set of grants unusable, before touching the database. */
function grantProblem(
  kind: string,
  members: MemberGrant[],
  roles: RoleGrant[],
): "personal_grants" | "duplicate_grant" | "access_required" | null {
  if (kind === "personal") return members.length || roles.length ? "personal_grants" : null;
  if (
    new Set(members.map((member) => member.userId)).size !== members.length ||
    new Set(roles.map((role) => role.key)).size !== roles.length
  )
    return "duplicate_grant";
  // A shared mailbox needs someone who can read it; managing (trash, delete) is optional.
  if (!members.length && !roles.length) return "access_required";
  return null;
}

/**
 * Mailbox administration: create personal and shared addresses, grant shared mailboxes to
 * people or roles, and disable a mailbox (it keeps its address and mail, hidden from members). Message
 * content stays behind the mail Worker; this only edits Portal's own mailbox records.
 */
export function registerMailboxAdminRoutes({ app, db, config, authenticate }: RouteContext) {
  async function admin(c: Context) {
    const auth = await authenticate(getCookie(c, sessionCookieName(config.PUBLIC_ORIGIN)));
    if (!auth) return { response: c.json({ error: "unauthorized" }, 401) } as const;
    if (!hasAdminRole(auth)) return { response: c.json({ error: "forbidden" }, 403) } as const;
    return { auth } as const;
  }

  const audit = (
    tx: Prisma.TransactionClient,
    actorId: string,
    action: string,
    targetId: string,
    detail: Prisma.InputJsonValue,
  ) =>
    tx.auditEvent.create({
      data: { actorId, action, targetType: "mailbox", targetId, outcome: "success", detail },
    });

  /** Resolves role keys and checks people; new grants need an account that is not disabled. */
  async function resolveGrants(
    tx: Prisma.TransactionClient,
    members: MemberGrant[],
    roles: RoleGrant[],
    existingUserIds: string[] = [],
  ) {
    const users = await tx.user.findMany({
      where: { id: { in: members.map((member) => member.userId) } },
      select: { id: true, status: true },
    });
    const usable = users.filter(
      (user) => user.status !== "DISABLED" || existingUserIds.includes(user.id),
    );
    if (usable.length !== members.length) return { error: "invalid_members" } as const;
    const found = await tx.role.findMany({
      where: { key: { in: roles.map((role) => role.key) } },
      select: { id: true, key: true },
    });
    if (found.length !== roles.length) return { error: "unknown_role" } as const;
    return {
      roleRows: roles.map((role) => ({
        roleId: found.find((row) => row.key === role.key)!.id,
        canManage: role.canManage,
      })),
    } as const;
  }

  /** Messages per mailbox, placed by recipient exactly as members see them. */
  async function messageCounts() {
    const [place, counts] = await Promise.all([
      mailPlacement(db),
      db.mailMessage.groupBy({
        by: ["recipient"],
        where: { purgedAt: null },
        _count: { _all: true },
      }),
    ]);
    const totals = new Map<string, number>();
    for (const row of counts) {
      const box = place.mailboxOf(row.recipient);
      if (box) totals.set(box, (totals.get(box) ?? 0) + row._count._all);
    }
    return totals;
  }

  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/mailboxes",
      responses: { 200: json(mailboxAdminOverviewSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const [mailboxes, people, roles, counts] = await Promise.all([
        db.mailbox.findMany({ include, orderBy: [{ kind: "asc" }, { label: "asc" }] }),
        db.user.findMany({
          orderBy: { displayName: "asc" },
          select: { id: true, username: true, displayName: true, status: true },
        }),
        db.role.findMany({ orderBy: { key: "asc" }, select: { key: true, label: true } }),
        messageCounts(),
      ]);
      return c.json(
        {
          domain: MAIL_DOMAIN,
          mailboxes: mailboxes.map((box) => view(box, counts.get(box.id) ?? 0)),
          people,
          roles,
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/mailboxes",
      request: { body: json(createAdminMailboxSchema) },
      responses: { 201: json(adminMailboxSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const input = c.req.valid("json");
      if ((input.kind === "personal") !== Boolean(input.ownerId))
        return c.json({ error: "owner_required" }, 400);
      const problem = grantProblem(input.kind, input.members, input.roles);
      if (problem) return c.json({ error: problem }, 400);
      try {
        const created = await db.$transaction(
          async (tx) => {
            if (await tx.mailbox.findUnique({ where: { address: input.address } }))
              return { error: "mailbox_exists" } as const;
            if (input.ownerId) {
              const owner = await tx.user.findUnique({ where: { id: input.ownerId } });
              if (!owner || owner.status === "DISABLED") return { error: "invalid_owner" } as const;
            }
            const grants = await resolveGrants(tx, input.members, input.roles);
            if ("error" in grants) return { error: grants.error } as const;
            const box = await tx.mailbox.create({
              data: {
                label: input.label,
                address: input.address,
                kind: input.kind,
                ownerId: input.ownerId ?? null,
                access: {
                  create:
                    input.kind === "personal"
                      ? [{ userId: input.ownerId!, canManage: true }]
                      : input.members,
                },
                roleAccess: { create: grants.roleRows },
              },
              include,
            });
            await audit(tx, result.auth.user.id, "mailbox.create", box.id, {
              address: input.address,
              kind: input.kind,
              members: input.members.length,
              roles: input.roles,
            });
            return { box } as const;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        if ("error" in created)
          return c.json({ error: created.error }, created.error === "mailbox_exists" ? 409 : 400);
        return c.json(view(created.box, 0), 201);
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ error: "mailbox_exists" }, 409);
        throw error;
      }
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/api/v1/admin/mailboxes/{id}",
      request: { params: idParam, body: json(updateAdminMailboxSchema) },
      responses: { 200: json(adminMailboxSchema), ...errors },
    }),
    async (c) => {
      const result = await admin(c);
      if ("response" in result) return result.response;
      const { id } = c.req.valid("param");
      const { expectedRevision, ...changes } = c.req.valid("json");
      try {
        const outcome = await db.$transaction(
          async (tx) => {
            const box = await tx.mailbox.findUnique({ where: { id }, include });
            if (!box) return { error: "not_found", status: 404 } as const;
            if (box.revision !== expectedRevision)
              return { error: "mailbox_changed", status: 409 } as const;
            // Unknown recipients need somewhere to go.
            if (box.kind === "quarantine" && changes.enabled === false)
              return { error: "quarantine_required", status: 400 } as const;
            const members =
              changes.members ??
              (box.kind === "personal"
                ? []
                : box.access.map(({ userId, canManage }) => ({ userId, canManage })));
            const roles =
              changes.roles ??
              box.roleAccess.map(({ role, canManage }) => ({ key: role.key, canManage }));
            const problem = grantProblem(box.kind, members, roles);
            if (problem) return { error: problem, status: 400 } as const;
            const grants = await resolveGrants(
              tx,
              changes.members ?? [],
              roles,
              box.access.map((grant) => grant.userId),
            );
            if ("error" in grants) return { error: grants.error, status: 400 } as const;
            await tx.mailbox.update({
              where: { id },
              data: {
                ...(changes.label !== undefined ? { label: changes.label } : {}),
                ...(changes.enabled !== undefined ? { enabled: changes.enabled } : {}),
                ...(changes.members ? { access: { deleteMany: {}, create: changes.members } } : {}),
                ...(changes.roles
                  ? { roleAccess: { deleteMany: {}, create: grants.roleRows } }
                  : {}),
                revision: { increment: 1 },
              },
            });
            await audit(tx, result.auth.user.id, "mailbox.update", id, {
              fields: Object.keys(changes),
              ...(changes.enabled !== undefined ? { enabled: changes.enabled } : {}),
              ...(changes.roles ? { roles: changes.roles } : {}),
              ...(changes.members ? { members: changes.members.length } : {}),
            });
            return { box: await tx.mailbox.findUniqueOrThrow({ where: { id }, include }) } as const;
          },
          { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
        );
        if ("error" in outcome) return c.json({ error: outcome.error }, outcome.status);
        const counts = await messageCounts();
        return c.json(view(outcome.box, counts.get(id) ?? 0), 200);
      } catch (error) {
        if (isTransactionWriteConflict(error)) return c.json({ error: "mailbox_changed" }, 409);
        throw error;
      }
    },
  );
}
