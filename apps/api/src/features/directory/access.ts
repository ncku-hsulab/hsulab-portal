import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";

/**
 * The roles an entry's 誰看得到 is matched against. An administrator also counts as 成員, so a
 * member's app shown to 成員 appears for administrators too (2026-12-04). Directory visibility
 * only: gateway access and SSO role checks use the person's real roles.
 */
export function directoryRoleKeys(roles: readonly string[]): string[] {
  return roles.includes("admin") && !roles.includes("member") ? [...roles, "member"] : [...roles];
}

/** Directory visibility only; protocol login checks its separate access roles. */
export const visibleTo = (roles: string[]) => ({
  enabled: true,
  listed: true,
  directoryRoles: { some: { role: { key: { in: directoryRoleKeys(roles) } } } },
});

/**
 * What one person's app list shows. The NAS app (set up in the NAS settings) appears for
 * exactly the people with an active NAS account, whatever their roles. An OIDC/SAML app linked
 * to a route never appears on its own: the route's entry stands for both.
 */
export async function directoryWhere(
  db: Db,
  nasClientId: string,
  user: { id: string },
  roles: string[],
): Promise<Prisma.ApplicationWhereInput> {
  const hasNas = await db.nasAccount.count({
    where: {
      userId: user.id,
      status: "ACTIVE",
      nasUid: { not: null },
      OR: [
        { tier: "MEMBER", user: { status: "ACTIVE", nasTier: "MEMBER" } },
        { tier: "ADMIN", user: { status: "ACTIVE", nasTier: "ADMIN" } },
      ],
    },
  });
  const notNas: Prisma.ApplicationWhereInput = {
    OR: [{ oidcClientId: null }, { oidcClientId: { not: nasClientId } }],
  };
  const visible: Prisma.ApplicationWhereInput = hasNas
    ? {
        OR: [
          { ...visibleTo(roles), ...notNas },
          { enabled: true, listed: true, oidcClientId: nasClientId },
        ],
      }
    : { ...visibleTo(roles), ...notNas };
  // A route's sign-in app is part of the route's entry, whatever its own listing says.
  return { ...visible, ssoRoute: { is: null } };
}
