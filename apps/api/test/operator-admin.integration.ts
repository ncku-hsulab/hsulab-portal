import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createDb } from "../src/lib/db.ts";

const url = new URL(process.env.DATABASE_URL ?? "");
if (url.host !== "127.0.0.1:55432")
  throw new Error("This check runs only against the local container");
url.pathname = "/portal_oidc_flow_test";
const db = createDb(url.href);
const username = `operator-test-${randomUUID().slice(0, 8)}`;
const email = `${username}@hsulab.test`;
const command = (add: boolean) =>
  spawnSync(
    process.execPath,
    [
      "apps/api/src/scripts/bootstrap.ts",
      ...(add ? ["--add-admin"] : []),
      username,
      email,
      "Operator Test",
    ],
    { env: { ...process.env, DATABASE_URL: url.href }, encoding: "utf8" },
  );

try {
  const created = command(true);
  assert.equal(created.status, 0, created.stderr);
  const user = await db.user.findUniqueOrThrow({
    where: { username },
    include: { roles: { include: { role: true } } },
  });
  assert.equal(user.status, "PENDING");
  assert.equal(user.emailVerifiedAt, null);
  assert.deepEqual(
    user.roles.map((row) => row.role.key),
    ["admin"],
  );
  assert.equal(command(false).status, 1);
  assert.equal(command(true).status, 1);
  assert.equal(await db.user.count({ where: { username } }), 1);
  assert.equal(
    await db.auditEvent.count({
      where: { action: "operator.admin.create", targetId: user.id },
    }),
    1,
  );
  process.stdout.write(
    "Operator admin creation preserves verification, uniqueness and bootstrap guard.\n",
  );
} finally {
  const user = await db.user.findUnique({ where: { username } });
  if (user) {
    await db.auditEvent.deleteMany({ where: { targetId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
  await db.$disconnect();
}
