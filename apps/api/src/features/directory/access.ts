import type { Prisma } from "../../generated/prisma/client.ts";
import type { Db } from "../../lib/db.ts";

/** Directory visibility only; protocol login checks its separate access roles. */
export const visibleTo = (roles: string[]) => ({
  enabled: true,
  listed: true,
  directoryRoles: { some: { role: { key: { in: roles } } } },
});

/**
 * What one person's app list shows. The NAS app (set up in the NAS settings) appears for
 * exactly the people with an active NAS account, whatever their roles.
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
  return hasNas
    ? {
        OR: [
          { ...visibleTo(roles), ...notNas },
          { enabled: true, listed: true, oidcClientId: nasClientId },
        ],
      }
    : { ...visibleTo(roles), ...notNas };
}
