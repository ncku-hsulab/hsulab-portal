import type { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { deploymentClient, deploymentSp } from "../application-sso/settings.ts";

/**
 * Who may manage which apps in 實驗室服務 (應用目錄 and 應用路由).
 *
 * Administrators manage every app. Members manage only the apps they own; an app without an
 * owner is administrator-managed. First-party clients (NAS, the website directory and anything
 * configured by deployment) stay administrator-only even if an owner were recorded. Every
 * endpoint checks this on the server; a member asking for someone else's app gets 404.
 */
export type AppActor = { user: { id: string }; roles: readonly string[] };
type AppIdentity = { ownerId: string | null; slug: string; oidcClientId: string | null };

/** Members and administrators may use the lab services pages. */
export function canUseLabServices(auth: AppActor | null): auth is AppActor {
  return Boolean(auth && (hasAdminRole(auth) || auth.roles.includes("member")));
}

/**
 * Slugs and OIDC clients whose credentials or special claims come from deployment settings.
 * Creating or managing these would hand a member a first-party client, so only admins may.
 */
export function isReservedApp(
  config: Config,
  app: Pick<AppIdentity, "slug" | "oidcClientId">,
): boolean {
  if (app.slug === "nas" || app.slug === "portal" || deploymentSp(config, app.slug)) return true;
  if (!app.oidcClientId) return false;
  return (
    app.oidcClientId === config.NAS_OIDC_CLIENT_ID ||
    app.oidcClientId === config.WEBSITE_DIRECTORY_CLIENT_ID ||
    Boolean(deploymentClient(config, app.oidcClientId))
  );
}

export function canManageApp(config: Config, auth: AppActor, app: AppIdentity): boolean {
  if (hasAdminRole(auth)) return true;
  // Losing the member role also ends managing the apps one owns.
  return canUseLabServices(auth) && app.ownerId === auth.user.id && !isReservedApp(config, app);
}

/** Who an app may be handed to: the person's state and roles, or null when no such account. */
export type NextOwner = { status: string; roles: readonly string[] } | null;

/**
 * Handing an app on (route owner, 2026-12-04): administrators may give it to anyone or to no
 * one; its owner may give it to another active member (or administrator) but not leave it
 * ownerless. The caller has already checked that the person may manage the app. Returns the
 * error code, or null when the change is allowed.
 */
export function ownerChangeError(
  auth: AppActor,
  ownerId: string | null,
  next: NextOwner,
): "owner_required" | "unknown_owner" | "owner_not_member" | null {
  if (ownerId === null) return hasAdminRole(auth) ? null : "owner_required";
  if (!next) return "unknown_owner";
  if (hasAdminRole(auth)) return null;
  const canOwn = next.roles.includes("admin") || next.roles.includes("member");
  return next.status === "ACTIVE" && canOwn ? null : "owner_not_member";
}

/** Who can be offered as the next owner: active people who can use lab services. */
export function ownerCandidatesWhere(query?: string): Prisma.UserWhereInput {
  return {
    status: "ACTIVE",
    roles: { some: { role: { key: { in: ["member", "admin"] } } } },
    ...(query
      ? {
          OR: [
            { displayName: { contains: query, mode: "insensitive" } },
            { username: { contains: query, mode: "insensitive" } },
          ],
        }
      : {}),
  };
}

/** The apps a person may list. `mine` narrows an administrator's list to the apps they own. */
export function manageableAppsWhere(
  auth: AppActor,
  options: { mine?: boolean } = {},
): Prisma.ApplicationWhereInput {
  return hasAdminRole(auth) && !options.mine ? {} : { ownerId: auth.user.id };
}

/**
 * The app with this id when the person may manage it; null otherwise (answer 404 either way,
 * so a member cannot tell other apps exist).
 */
export async function requireAppAccess<T extends Prisma.ApplicationInclude>(
  db: Db | Prisma.TransactionClient,
  config: Config,
  auth: AppActor,
  id: string,
  include?: T,
): Promise<Prisma.ApplicationGetPayload<{ include: T }> | null> {
  const record = (await db.application.findFirst({
    where: { id, ...manageableAppsWhere(auth) },
    ...(include ? { include } : {}),
  })) as Prisma.ApplicationGetPayload<{ include: T }> | null;
  return record && canManageApp(config, auth, record) ? record : null;
}
