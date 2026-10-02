import { z } from "zod";
import { createDb } from "../lib/db.ts";
import { Prisma } from "../generated/prisma/client.ts";

const db = createDb(z.url().parse(process.env.DATABASE_URL));
const [action, label, address, ...grants] = process.argv.slice(2);
try {
  if (action !== "quarantine" && action !== "personal" && action !== "shared")
    throw new Error(
      "mailbox.ts quarantine LABEL - USER:manage... | personal LABEL ADDRESS OWNER | shared LABEL ADDRESS USER:read|manage...",
    );
  const name = z.string().trim().min(1).max(80).parse(label);
  const mail =
    action === "quarantine"
      ? null
      : z
          .email()
          .refine((v) => v.endsWith("@hsulab.net"))
          .parse(address?.toLowerCase());
  const parsed = grants.map((value) => {
    const [username, permission, extra] = value.split(":");
    if (
      extra !== undefined ||
      (action === "personal"
        ? permission !== undefined
        : !["read", "manage"].includes(permission ?? ""))
    )
      throw new Error("Use an owner username or explicit USER:read / USER:manage grants");
    return {
      username: z.string().min(1).parse(username),
      canManage: action === "personal" || permission === "manage",
    };
  });
  if (
    !parsed.length ||
    !parsed.some((u) => u.canManage) ||
    (action === "personal" && parsed.length !== 1)
  )
    throw new Error("Specify the owner or at least one manager");
  await db.$transaction(
    async (tx) => {
      const users = await Promise.all(
        parsed.map(async (grant) => {
          const user = await tx.user.findUniqueOrThrow({ where: { username: grant.username } });
          if (user.status === "DISABLED")
            throw new Error("Cannot grant access to a disabled account");
          return { userId: user.id, canManage: grant.canManage };
        }),
      );
      if (new Set(users.map((u) => u.userId)).size !== users.length)
        throw new Error("Duplicate member");
      const existing = await tx.mailbox.findFirst({
        where: mail ? { address: mail } : { kind: "quarantine" },
      });
      if (
        existing &&
        (existing.kind !== action ||
          (action === "personal" && existing.ownerId !== users[0]!.userId))
      )
        throw new Error("Existing mailbox ownership differs; do not reassign private messages");
      const box =
        existing ??
        (await tx.mailbox.create({
          data: {
            label: name,
            address: mail,
            kind: action,
            ownerId: action === "personal" ? users[0]!.userId : null,
          },
        }));
      await tx.mailbox.update({ where: { id: box.id }, data: { label: name, enabled: true } });
      await tx.mailboxAccess.deleteMany({ where: { mailboxId: box.id } });
      await tx.mailboxAccess.createMany({ data: users.map((u) => ({ ...u, mailboxId: box.id })) });
      await tx.auditEvent.create({
        data: {
          action: "operator.mailbox.configure",
          targetType: "mailbox",
          targetId: box.id,
          outcome: "success",
        },
      });
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  console.log("Mailbox and explicit access grants saved.");
} finally {
  await db.$disconnect();
}
