import type { Prisma } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { hasAdminRole } from "../../lib/security.ts";
import { deploymentClient, deploymentSp } from "../application-sso/settings.ts";

/**
 * Who may manage which apps in 實驗室服務 (應用目錄 and 應用路由).
 *
 * Administrators manage every app. Members manage the apps they own, and the apps owned by a
 * role they hold (2026-12-04); an app without an owner is administrator-managed. Roles are read
 * on every request, so leaving a role ends managing its apps at once. First-party clients (NAS,
 * the website directory and anything configured by deployment) stay administrator-only even if
 * an owner were recorded. Every endpoint checks this on the server; a member asking for someone
 * else's app gets 404.
 */
export type AppActor = { user: { id: string }; roles: readonly string[] };
type AppIdentity = {
  ownerId: string | null;
  /** The owning role, when the caller loaded it (`ownerRoleKey` include); absent fails closed. */
  ownerRole?: { key: string } | null;
  slug: string;
  oidcClientId: string | null;
};

/** Include this wherever `canManageApp` is asked about a loaded app. */
export const ownerRoleKey = { select: { key: true } } as const;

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
  const owns =
    app.ownerId === auth.user.id ||
    Boolean(app.ownerRole && auth.roles.includes(app.ownerRole.key));
  return canUseLabServices(auth) && owns && !isReservedApp(config, app);
}

/** Who should own the app next: a person, a role, or nobody (administrators only). */
export type OwnerInput = { personId: string } | { roleId: string } | null;

/**
 * What the next owner turned out to be: a person's state and roles, a role's key and whether
 * it is a team role, or null when no such account or role exists.
 */
export type NextOwner =
  | { kind: "person"; status: string; roles: readonly string[] }
  | { kind: "role"; key: string; team: boolean }
  | null;

export type OwnerChangeError =
  | "owner_required"
  | "unknown_owner"
  | "owner_not_member"
  | "role_not_held";

/**
 * Handing an app on (2026-12-04): administrators may give it to anyone, any role, or no one.
 * Its owner (the person, or anyone holding the owning role) may give it to another active
 * member (or administrator), or to a team role they hold themselves, but not leave it
 * ownerless. The caller has already checked that the person may manage the app. Returns the
 * error code, or null when the change is allowed.
 */
export function ownerChangeError(
  auth: AppActor,
  owner: OwnerInput,
  next: NextOwner,
): OwnerChangeError | null {
  if (owner === null) return hasAdminRole(auth) ? null : "owner_required";
  if (!next) return "unknown_owner";
  if (hasAdminRole(auth)) return null;
  if (next.kind === "role")
    return next.team && auth.roles.includes(next.key) ? null : "role_not_held";
  const canOwn = next.roles.includes("admin") || next.roles.includes("member");
  return next.status === "ACTIVE" && canOwn ? null : "owner_not_member";
}

/** Database columns for an owner choice: exactly one of the two, or neither. */
export function ownerColumns(owner: OwnerInput) {
  return {
    ownerId: owner && "personId" in owner ? owner.personId : null,
    ownerRoleId: owner && "roleId" in owner ? owner.roleId : null,
  };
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
  if (hasAdminRole(auth) && !options.mine) return {};
  return {
    OR: [
      { ownerId: auth.user.id },
      ...(auth.roles.length ? [{ ownerRole: { key: { in: [...auth.roles] } } }] : []),
    ],
  };
}

/** Team roles one may hand an app to: every team role for administrators, else the ones held. */
export function ownerRoleCandidatesWhere(auth: AppActor, query?: string): Prisma.RoleWhereInput {
  return {
    team: true,
    ...(hasAdminRole(auth) ? {} : { key: { in: [...auth.roles] } }),
    ...(query ? { label: { contains: query, mode: "insensitive" } } : {}),
  };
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
    include: { ...include, ownerRole: ownerRoleKey },
  })) as
    | (Prisma.ApplicationGetPayload<{ include: T }> & { ownerRole: { key: string } | null })
    | null;
  return record && canManageApp(config, auth, record) ? record : null;
}

/** An owner choice as audit detail records it. */
export function ownerDetail(owner: OwnerInput) {
  if (owner === null) return null;
  return "personId" in owner
    ? { kind: "person" as const, id: owner.personId }
    : { kind: "role" as const, id: owner.roleId };
}

/** Active people holding a role: who hears about the apps it owns. */
export async function roleHolders(
  db: Db | Prisma.TransactionClient,
  roleId: string,
): Promise<string[]> {
  const rows = await db.user.findMany({
    where: { status: "ACTIVE", roles: { some: { roleId } } },
    select: { id: true },
    orderBy: { id: "asc" },
  });
  return rows.map((row) => row.id);
}
