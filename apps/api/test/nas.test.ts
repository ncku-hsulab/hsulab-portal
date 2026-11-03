import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  acceptablePassword,
  assertOwnership,
  nasMarker,
  nasUsername,
} from "../src/features/nas/accounts.ts";
import { nasPasswordSchema } from "../src/features/nas/contracts.ts";
import { readConfig } from "../src/lib/config.ts";
import type { NasAccount } from "../src/generated/prisma/client.ts";

test("NAS ownership, environment isolation and password policy fail closed", () => {
  const config = readConfig({
    DATABASE_URL: "postgresql://localhost/unused",
    PUBLIC_ORIGIN: "http://localhost:5174",
    OTP_SECRET: "0".repeat(32),
  });
  const userId = randomUUID();
  const username = nasUsername(config, userId, "some.user");
  const account: NasAccount = {
    userId,
    username,
    nasUid: 1033,
    tier: "MEMBER",
    status: "ACTIVE",
    version: 1,
    passwordSetAt: null,
    errorCode: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const remote = { name: username, uid: 1033, description: nasMarker(config, userId) };
  assert.doesNotThrow(() => assertOwnership(config, account, remote));
  for (const changed of [
    { ...remote, uid: 1034 },
    { ...remote, name: "student" },
    { ...remote, description: "Original NAS user" },
  ])
    assert.throws(() => assertOwnership(config, account, changed));
  assert.notEqual(
    username,
    nasUsername({ ...config, PUBLIC_ORIGIN: "https://portal.hsulab.net" }, userId, "some.user"),
  );
  assert.ok(username.length <= 31 && /^hsu_[a-z0-9_]+$/.test(username));
  const strong = { score: 4, entropy: 120 };
  assert.equal(
    acceptablePassword("a genuinely long passphrase ! 724", ["Henry", "henry@hsulab.net"], strong),
    true,
  );
  assert.equal(acceptablePassword("Henry really long password ! 724", ["Henry"], strong), false);
  assert.equal(
    acceptablePassword("a genuinely long passphrase ! 724", [], { score: 3, entropy: 120 }),
    false,
  );
  assert.equal(
    acceptablePassword("a genuinely long passphrase ! 724", [], { score: 4, entropy: 59 }),
    false,
  );
  assert.equal(
    nasPasswordSchema.safeParse({ version: 1, password: "中文".repeat(30) }).success,
    false,
  );
  assert.equal(
    nasPasswordSchema.safeParse({ version: 1, password: "strong-password\0example" }).success,
    false,
  );
});
