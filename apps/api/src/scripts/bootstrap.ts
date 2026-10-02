import { z } from "zod";
import { createDb } from "../lib/db.ts";
import { normalizedIdentity } from "../lib/security.ts";
import { createUserSchema } from "../http/contracts.ts";
import { Prisma } from "../generated/prisma/client.ts";

// Explicit host-operator command; never exposed through an unauthenticated API.
const addAdmin = process.argv[2] === "--add-admin";
const websiteAdmin = process.argv[addAdmin ? 3 : 2] === "--website-admin";
const args = z
  .tuple([
    createUserSchema.shape.username,
    createUserSchema.shape.email,
    createUserSchema.shape.displayName,
  ])
  .parse(process.argv.slice((addAdmin ? 3 : 2) + (websiteAdmin ? 1 : 0)));
const url = z.string().url().parse(process.env.DATABASE_URL);
const db = createDb(url);

try {
  const [username, email, displayName] = args;
  const isolationLevel = addAdmin
    ? Prisma.TransactionIsolationLevel.ReadCommitted
    : Prisma.TransactionIsolationLevel.Serializable;
  await db.$transaction(
    async (tx) => {
      if (!addAdmin && (await tx.user.count()) !== 0)
        throw new Error("Bootstrap is only permitted on an empty user database");
      const admin = await tx.role.upsert({
        where: { key: "admin" },
        update: {},
        create: { key: "admin", label: "Administrator" },
      });
      await tx.role.upsert({
        where: { key: "member" },
        update: {},
        create: { key: "member", label: "Member" },
      });
      const websiteRole = websiteAdmin
        ? await tx.role.findUniqueOrThrow({ where: { key: "website:admin" } })
        : null;
      const user = await tx.user.create({
        data: {
          username: normalizedIdentity(username),
          email: normalizedIdentity(email),
          displayName,
          roles: {
            create: [admin, ...(websiteRole ? [websiteRole] : [])].map((role) => ({
              roleId: role.id,
            })),
          },
        },
      });
      await tx.auditEvent.create({
        data: {
          action: addAdmin ? "operator.admin.create" : "bootstrap.admin",
          targetType: "user",
          targetId: user.id,
          outcome: "success",
          detail: { roles: websiteAdmin ? ["admin", "website:admin"] : ["admin"] },
        },
      });
    },
    { isolationLevel },
  );
  process.stdout.write(
    "Admin created. Complete email verification before registering a passkey.\n",
  );
} finally {
  await db.$disconnect();
}
