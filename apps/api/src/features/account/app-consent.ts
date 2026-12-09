import { createRoute, z } from "@hono/zod-openapi";
import { errorSchema, okSchema } from "../../http/contracts.ts";
import type { RouteContext } from "../../http/context.ts";
import { json } from "../../http/context.ts";
import type { Db } from "../../lib/db.ts";
import { effectiveRoles } from "../../lib/security.ts";
import { LAB_OWNER_ROLE } from "../admin/app-access.ts";

/**
 * One-time consent for OIDC apps a member owns (2026-12-09). Lab apps (owned by the `admin` role or
 * by an administrator) and first-party clients sign in silently; an app a member made shows, once per
 * person, its name, its owner and what it learns, and remembers the yes until the person revokes it
 * in 個人資料 › 授權的應用 or the app changes owner. Tokens follow the consent: without it the app's
 * existing tokens stop resolving (findAccount), so revoking takes effect at once.
 */

/** Load this with an app to ask `consentOwner` about it. */
export const consentOwnerInclude = {
  owner: {
    select: {
      id: true,
      kind: true,
      status: true,
      displayName: true,
      roles: { select: { role: { select: { key: true } } } },
    },
  },
  ownerRole: { select: { id: true, key: true, label: true } },
} as const;

type OwnedApp = {
  ownerId: string | null;
  ownerRoleId: string | null;
  owner: {
    kind: string;
    displayName: string;
    roles: { role: { key: string } }[];
  } | null;
  ownerRole: { key: string; label: string } | null;
};

/** Whether a member (not the lab) owns the app: then it learns only admitting roles and asks first. */
export function ownedByMember(app: Pick<OwnedApp, "owner" | "ownerRole">): boolean {
  if (app.ownerRole) return app.ownerRole.key !== LAB_OWNER_ROLE;
  return !(
    app.owner &&
    effectiveRoles(
      app.owner,
      app.owner.roles.map((row) => row.role.key),
    ).includes("admin")
  );
}

/** The owner a consent is tied to, or null when the app never asks (a lab app). */
export function consentOwner(app: OwnedApp): string | null {
  if (!ownedByMember(app)) return null;
  return app.ownerRoleId ? `role:${app.ownerRoleId}` : (app.ownerId ?? "none");
}

/** The owner's name on the consent page and in the list. */
export function ownerName(app: Pick<OwnedApp, "owner" | "ownerRole">): string {
  return app.ownerRole?.label ?? app.owner?.displayName ?? "已離開的成員";
}

/** Whether the person has said yes to this app under its current owner. */
export async function hasConsent(
  db: Db,
  userId: string,
  applicationId: string,
  owner: string,
): Promise<boolean> {
  const row = await db.applicationConsent.findUnique({
    where: { userId_applicationId: { userId, applicationId } },
    select: { owner: true },
  });
  return row?.owner === owner;
}

export async function grantConsent(
  db: Db,
  userId: string,
  applicationId: string,
  owner: string,
): Promise<void> {
  await db.$transaction([
    db.applicationConsent.upsert({
      where: { userId_applicationId: { userId, applicationId } },
      create: { userId, applicationId, owner },
      update: { owner, createdAt: new Date() },
    }),
    db.auditEvent.create({
      data: {
        actorId: userId,
        action: "app.consent.grant",
        targetType: "application",
        targetId: applicationId,
        outcome: "success",
      },
    }),
  ]);
}

/** What an app learns for the scopes it asks, as the consent page and list name it. */
export function sharedData(scope: string): string[] {
  const scopes = new Set(scope.split(/\s+/));
  return [
    ...(scopes.has("profile") ? ["姓名與帳號名稱"] : []),
    ...(scopes.has("email") ? ["Email"] : []),
    ...(scopes.has("roles") ? ["你在這個應用的角色"] : []),
  ];
}

const consentSchema = z
  .object({
    applicationId: z.string().uuid(),
    name: z.string(),
    owner: z.string(),
    url: z.string(),
    grantedAt: z.string(),
  })
  .openapi("AppConsent");

/** 個人資料 › 授權的應用: the member-owned apps this person let in, and revoking one. */
export function registerAppConsentRoutes({ app, db, authenticateRequest }: RouteContext): void {
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/me/app-consents",
      responses: { 200: json(z.array(consentSchema)), 401: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const rows = await db.applicationConsent.findMany({
        where: { userId: auth.user.id },
        orderBy: { createdAt: "desc" },
        include: { application: { include: consentOwnerInclude } },
      });
      return c.json(
        rows
          // A consent given to an earlier owner no longer counts, so it is not listed either.
          .filter((row) => consentOwner(row.application) === row.owner)
          .map((row) => ({
            applicationId: row.applicationId,
            name: row.application.name,
            owner: ownerName(row.application),
            url: row.application.url,
            grantedAt: row.createdAt.toISOString(),
          })),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/me/app-consents/{id}/revoke",
      request: { params: z.object({ id: z.string().uuid() }) },
      responses: { 200: json(okSchema), 401: json(errorSchema), 404: json(errorSchema) },
    }),
    async (c) => {
      const auth = await authenticateRequest(c);
      if (!auth) return c.json({ error: "unauthorized" }, 401);
      const { id } = c.req.valid("param");
      const removed = await db.$transaction(async (tx) => {
        const { count } = await tx.applicationConsent.deleteMany({
          where: { userId: auth.user.id, applicationId: id },
        });
        if (count === 0) return false;
        await tx.auditEvent.create({
          data: {
            actorId: auth.user.id,
            action: "app.consent.revoke",
            targetType: "application",
            targetId: id,
            outcome: "success",
          },
        });
        return true;
      });
      return removed ? c.json({ ok: true as const }, 200) : c.json({ error: "not_found" }, 404);
    },
  );
}
