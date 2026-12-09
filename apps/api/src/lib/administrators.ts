import type { Prisma } from "../generated/prisma/client.ts";
import type { Db } from "./db.ts";

/**
 * Who is an administrator: a person (never an automation test account) who holds the `admin` role. The
 * role row is the one source of truth. The directory snapshot sends the same flag to HsuLab Connect, and
 * granting or removing the role is a high-risk change (users-routes: a recent identity check, and an
 * audit event).
 */
export function isAdministrator(person: { kind: string }, roleKeys: readonly string[]): boolean {
  return person.kind !== "AUTOMATION" && roleKeys.includes("admin");
}

/** The one database filter for "the administrators", for every query that lists or counts them. */
export function administratorWhere(): Prisma.UserWhereInput {
  return { kind: "PERSON", roles: { some: { role: { key: "admin" } } } };
}

/**
 * Whether another administrator can carry on after `id` stops being one (disabled, forced into recovery, or
 * deleted): an active administrator with sign-in methods, who is not in recovery.
 */
export async function hasOtherAdministrator(db: Pick<Db, "user">, id: string): Promise<boolean> {
  const others = await db.user.count({
    where: {
      AND: [
        administratorWhere(),
        { status: "ACTIVE" },
        { mfaRecoveryRequired: false },
        { id: { not: id } },
      ],
    },
  });
  return others > 0;
}
