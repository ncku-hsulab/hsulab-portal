import { z } from "zod";
import { createDb } from "../lib/db.ts";
import { normalizedIdentity } from "../lib/security.ts";

const args = z
  .tuple([z.string().min(1), z.email(), z.string().min(1)])
  .parse(process.argv.slice(2));
const url = z.string().url().parse(process.env.DATABASE_URL);
const db = createDb(url);

try {
  if ((await db.user.count()) !== 0)
    throw new Error("Bootstrap is only permitted on an empty user database");
  const [username, email, displayName] = args;
  await db.$transaction(async (tx) => {
    const admin = await tx.role.create({ data: { key: "admin", label: "Administrator" } });
    await tx.role.create({ data: { key: "member", label: "Member" } });
    const user = await tx.user.create({
      data: {
        username: normalizedIdentity(username),
        email: normalizedIdentity(email),
        displayName,
        roles: { create: { roleId: admin.id } },
      },
    });
    await tx.auditEvent.create({
      data: {
        action: "bootstrap.admin",
        targetType: "user",
        targetId: user.id,
        outcome: "success",
      },
    });
  });
  process.stdout.write(
    "Initial admin created. Complete email verification before registering a passkey.\n",
  );
} finally {
  await db.$disconnect();
}
