import { adminRosterState, isAdministrator, noOtherSigningAdmin } from "../../lib/admin-roster.ts";
import { createRoute, z } from "@hono/zod-openapi";
import type { Prisma } from "../../generated/prisma/client.ts";
import { errorSchema } from "../../http/contracts.ts";
import { isRecentlyVerified, json, type RouteContext } from "../../http/context.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { lockApplications } from "./app-access.ts";
import { routeHost, routeSuffixes, type RouteAddress } from "../app-routes/suffixes.ts";
import { requestNasSync } from "../nas/sync.ts";

/*
 * Deleting a member (2026-12-08). Never blocked: what goes, what changes hands and what stays
 * is shown first (GET …/deletion), then POST …/delete removes the account in one transaction.
 *
 * - Deleted with the account (FK cascade): sign-ins, Passkeys, MFA, linked sign-in methods
 *   (GitHub/Google: the GitHub sync then removes Portal-invited org access), API and access
 *   tokens, automation keys, roles, notifications, settings and push devices, sign-in requests
 *   and device approvals, mailbox grants. Gateway and Connect directory triggers fire on the
 *   delete, so gateways and HsuLab Connect drop the person's access.
 * - Handed to the 管理員 role: the apps they own (a route and its sign-in app together; a
 *   MEMBER-zone route keeps its address because its namespace is stored) and their personal
 *   mailboxes, which become shared mailboxes the admin role manages.
 * - Connect machines they own lose their owner in Portal: only administrators attach routes.
 * - The NAS account is queued as a NasDeletion: the NAS job backs the home folder up, deletes
 *   the DSM account and removes the backup after 30 days. The deletion does not wait for DSM.
 * - Kept: audit records, announcements they wrote (author no longer shown), the website.
 *   Their MEMBER routes keep `namespace`, so the address stays theirs-in-name; a per-member
 *   prefix record must survive the user (tombstone) so no new account inherits it.
 */

export const userDeletionSchema = z
  .object({
    user: z.object({
      id: z.uuid(),
      username: z.string(),
      displayName: z.string(),
      kind: z.enum(["PERSON", "AUTOMATION"]),
    }),
    /** The signed-in administrator's own account: POST …/delete answers 409 cannot_delete_self. */
    self: z.boolean(),
    /** Sign-ins that end at once. */
    sessions: z.number().int(),
    passkeys: z.number().int(),
    /** API tokens and route access tokens that stop working. */
    apiTokens: z.number().int(),
    accessTokens: z.number().int(),
    automationKeys: z.number().int(),
    pushDevices: z.number().int(),
    /** Role labels the person loses (system and team roles). */
    roles: z.array(z.string()),
    /** Linked sign-in providers (GITHUB, GOOGLE, …). */
    signInLinks: z.array(z.string()),
    /** Apps they own; the 管理員 role owns them afterwards. A route's sign-in app is folded in. */
    apps: z.array(
      z.object({
        id: z.uuid(),
        slug: z.string(),
        name: z.string(),
        /** The route's address; null for an app without a route. */
        hostname: z.string().nullable(),
        /** A MEMBER-zone route under their username: the address stays as it is. */
        memberZone: z.boolean(),
      }),
    ),
    /** Personal mailboxes; they become shared mailboxes the 管理員 role manages. */
    mailboxes: z.array(z.object({ id: z.uuid(), address: z.string(), label: z.string() })),
    /** Shared mailboxes they had access to; only their own grant goes. */
    sharedMailboxes: z.number().int(),
    /** The Portal-managed NAS account; it and its home folder (backed up 30 days) go. */
    nas: z.object({ username: z.string() }).nullable(),
    /** HsuLab Connect machines Connect reports them as owner of. */
    machines: z.number().int(),
    /** Announcements they wrote; kept, without an author. */
    announcements: z.number().int(),
  })
  .openapi("UserDeletion");

export const userDeletedSchema = z
  .object({
    ok: z.literal(true),
    /** The NAS account was queued for deletion (worked off in the background). */
    nasQueued: z.boolean(),
    /** Apps and mailboxes now owned by the 管理員 role. */
    appsHandedOver: z.number().int(),
    mailboxesHandedOver: z.number().int(),
  })
  .openapi("UserDeleted");

export type UserDeletion = z.infer<typeof userDeletionSchema>;

/** Everything deleting `id` affects; null when there is no such account. Changes nothing. */
export async function userDeletionPreview(
  db: Db,
  config: Config,
  id: string,
  actorId: string,
): Promise<UserDeletion | null> {
  const now = new Date();
  const user = await db.user.findUnique({
    where: { id },
    select: {
      id: true,
      username: true,
      displayName: true,
      kind: true,
      roles: { select: { role: { select: { label: true } } } },
      identities: { select: { provider: true } },
      nasAccount: { select: { username: true } },
      _count: {
        select: {
          passkeys: true,
          pushSubscriptions: true,
          automationKeys: true,
          announcements: true,
        },
      },
    },
  });
  if (!user) return null;
  const [sessions, apiTokens, accessTokens, owned, mailboxes, sharedMailboxes, machines] =
    await Promise.all([
      db.session.count({ where: { userId: id, revokedAt: null, expiresAt: { gt: now } } }),
      db.apiToken.count({ where: { userId: id, revokedAt: null, expiresAt: { gt: now } } }),
      db.accessToken.count({
        where: {
          ownerId: id,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
      }),
      db.application.findMany({
        where: { ownerId: id, ssoRoute: null },
        select: {
          id: true,
          slug: true,
          name: true,
          appRoute: {
            select: {
              hostnameLabel: true,
              ingress: true,
              customHost: true,
              zone: true,
              namespace: true,
            },
          },
        },
        orderBy: { name: "asc" },
      }),
      db.mailbox.findMany({
        where: { ownerId: id },
        select: { id: true, address: true, label: true },
        orderBy: { label: "asc" },
      }),
      db.mailboxAccess.count({ where: { userId: id, mailbox: { kind: { not: "personal" } } } }),
      db.connectMachinePolicy.count({ where: { ownerUserId: id, removedAt: null } }),
    ]);
  const suffixes = routeSuffixes(config);
  const hostOf = (route: RouteAddress) =>
    suffixes ? routeHost(suffixes, route) : route.hostnameLabel;
  return {
    user: { id: user.id, username: user.username, displayName: user.displayName, kind: user.kind },
    self: id === actorId,
    sessions,
    passkeys: user._count.passkeys,
    apiTokens,
    accessTokens,
    automationKeys: user._count.automationKeys,
    pushDevices: user._count.pushSubscriptions,
    roles: user.roles.map((row) => row.role.label),
    signInLinks: [...new Set(user.identities.map((row) => row.provider))],
    apps: owned.map((app) => ({
      id: app.id,
      slug: app.slug,
      name: app.name,
      hostname: app.appRoute ? hostOf(app.appRoute) : null,
      memberZone: app.appRoute?.zone === "MEMBER",
    })),
    mailboxes: mailboxes.map((box) => ({
      id: box.id,
      address: box.address ?? "",
      label: box.label,
    })),
    sharedMailboxes,
    nas: user.nasAccount ? { username: user.nasAccount.username } : null,
    machines,
    announcements: user._count.announcements,
  };
}

type Deleted = { nasQueued: boolean; appsHandedOver: number; mailboxesHandedOver: number };

/**
 * Deletes the account with everything the preview lists; null when it no longer exists. Refused
 * with `last_admin` when the account is the last administrator who can sign a roster change.
 */
export async function deleteUser(
  db: Db,
  id: string,
  actorId: string,
): Promise<Deleted | null | { refused: "last_admin" }> {
  const result = await db.$transaction(
    async (tx) => {
      // The NAS reconciler claims an account under this lock; it skips while we hold it.
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`nas-account:${id}`}, 0))::text`;
      const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "User" WHERE id = ${id}::uuid FOR UPDATE`;
      if (!locked) return null;
      const user = await tx.user.findUniqueOrThrow({
        where: { id },
        include: { nasAccount: true, roles: { include: { role: true } } },
      });
      const rosterState = adminRosterState();
      if (
        isAdministrator(
          user,
          user.roles.map((row) => row.role.key),
          rosterState,
        ) &&
        (await noOtherSigningAdmin(tx, rosterState, id))
      )
        return { refused: "last_admin" as const };
      const admin = await tx.role.upsert({
        where: { key: "admin" },
        create: { key: "admin", label: "Administrator" },
        update: {},
        select: { id: true },
      });
      const audit = (data: Omit<Prisma.AuditEventUncheckedCreateInput, "actorId" | "outcome">) =>
        tx.auditEvent.create({ data: { ...data, actorId, outcome: "success" } });

      // Apps: one update; the owner-pair trigger keeps a route and its sign-in app together.
      // MEMBER routes keep their address: the hand-over changes the owner, never the namespace.
      // TODO: once the per-person prefix model lands, keep the deleted person's prefix reserved
      // (it must not be taken by someone else); not built here.
      const apps = await tx.application.findMany({
        where: { ownerId: id },
        select: { id: true, slug: true },
      });
      // Locked in id order, like every owner change, so a concurrent hand-off cannot deadlock.
      await lockApplications(
        tx,
        apps.map((app) => app.id),
      );
      if (apps.length)
        await tx.application.updateMany({
          where: { ownerId: id },
          data: { ownerId: null, ownerRoleId: admin.id },
        });
      for (const app of apps)
        await audit({
          action: "user.delete.app_handover",
          targetType: "application",
          targetId: app.id,
          detail: { slug: app.slug, fromUserId: id, toRole: "admin" },
        });

      // Personal mailboxes become shared mailboxes the admin role manages; mail is kept.
      const mailboxes = await tx.mailbox.findMany({
        where: { ownerId: id },
        select: { id: true, address: true },
      });
      for (const box of mailboxes) {
        await tx.mailbox.update({
          where: { id: box.id },
          data: { kind: "shared", ownerId: null, revision: { increment: 1 } },
        });
        await tx.mailboxRoleAccess.upsert({
          where: { mailboxId_roleId: { mailboxId: box.id, roleId: admin.id } },
          create: { mailboxId: box.id, roleId: admin.id, canManage: true },
          update: { canManage: true },
        });
        await audit({
          action: "user.delete.mailbox_handover",
          targetType: "mailbox",
          targetId: box.id,
          detail: { address: box.address, fromUserId: id, toRole: "admin" },
        });
      }

      // Machines Connect reported as theirs: without an owner only administrators attach routes.
      const machines = await tx.connectMachinePolicy.updateMany({
        where: { ownerUserId: id },
        data: { ownerUserId: null },
      });
      if (machines.count)
        await audit({
          action: "user.delete.machine_owner_cleared",
          targetType: "user",
          targetId: id,
          detail: { machines: machines.count },
        });

      // The NAS account: queued with what proves ownership, then the binding itself goes.
      const nas = user.nasAccount;
      if (nas) {
        const now = new Date();
        await tx.nasDeletion.create({
          data: {
            userId: id,
            username: nas.username,
            nasUid: nas.nasUid,
            // A pass still talking to DSM for this account finishes before deletion starts.
            notBefore: nas.leaseUntil && nas.leaseUntil > now ? nas.leaseUntil : now,
            requestedById: actorId,
          },
        });
        await tx.nasPasswordVault.deleteMany({ where: { userId: id } });
        await tx.nasAccount.delete({ where: { userId: id } });
        await audit({
          action: "user.delete.nas_queued",
          targetType: "user",
          targetId: id,
          detail: { nasUsername: nas.username, nasUid: nas.nasUid },
        });
      }
      await tx.oAuthState.deleteMany({ where: { userId: id } });

      await audit({
        action: "user.delete",
        targetType: "user",
        targetId: id,
        detail: {
          username: user.username,
          kind: user.kind,
          status: user.status,
          roles: user.roles.map((row) => row.role.key),
          appsHandedOver: apps.length,
          mailboxesHandedOver: mailboxes.length,
          machinesCleared: machines.count,
          nasQueued: Boolean(nas),
        },
      });
      await tx.user.delete({ where: { id } });
      return {
        nasQueued: Boolean(nas),
        appsHandedOver: apps.length,
        mailboxesHandedOver: mailboxes.length,
      };
    },
    { timeout: 20_000 },
  );
  if (result && "nasQueued" in result && result.nasQueued) requestNasSync();
  return result;
}

/** GET /admin/users/{id}/deletion and POST /admin/users/{id}/delete. */
export function registerUserDeletionRoutes({ app, db, config, authenticateRequest }: RouteContext) {
  const params = z.object({ id: z.uuid() });
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/users/{id}/deletion",
      description:
        "What deleting this account removes, hands to the 管理員 role and keeps. Nothing changes. Administrators only.",
      request: { params },
      responses: {
        200: json(userDeletionSchema),
        401: json(errorSchema),
        403: json(errorSchema),
        404: json(errorSchema),
      },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      if (!hasAdminRole(auth)) return c.json({ error: "forbidden" }, 403);
      const preview = await userDeletionPreview(db, config, c.req.valid("param").id, auth.user.id);
      if (!preview) return c.json({ error: "not_found" }, 404);
      return c.json(preview, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/users/{id}/delete",
      description:
        "Deletes the account with everything GET …/deletion lists; never refused for what the account holds. Administrators only, with a recent identity check (403 recent_login_required). An administrator cannot delete their own account (409 cannot_delete_self), nor the last administrator who can sign a roster change (409 last_admin). The NAS account is deleted in the background.",
      request: { params },
      responses: {
        200: json(userDeletedSchema),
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
      if (!isRecentlyVerified(auth)) return c.json({ error: "recent_login_required" }, 403);
      const id = c.req.valid("param").id;
      if (id === auth.user.id) return c.json({ error: "cannot_delete_self" }, 409);
      const deleted = await deleteUser(db, id, auth.user.id);
      if (deleted && "refused" in deleted) return c.json({ error: deleted.refused }, 409);
      if (!deleted) return c.json({ error: "not_found" }, 404);
      return c.json({ ok: true as const, ...deleted }, 200);
    },
  );
}
