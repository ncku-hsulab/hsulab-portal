import assert from "node:assert/strict";
import test from "node:test";
import { directoryRoleKeys, visibleTo } from "../src/features/directory/access.ts";

test("directory visibility: an administrator also counts as 成員", () => {
  assert.deepEqual(directoryRoleKeys(["admin", "website:admin"]), [
    "admin",
    "website:admin",
    "member",
  ]);
  assert.deepEqual(directoryRoleKeys(["member", "admin"]), ["member", "admin"]);
  assert.deepEqual(directoryRoleKeys(["member"]), ["member"]);
  // Not the other way round: a member never matches entries shown only to 管理員.
  assert.deepEqual(directoryRoleKeys(["member", "website:editor"]), ["member", "website:editor"]);
  assert.deepEqual(visibleTo(["admin"]).directoryRoles.some.role.key.in, ["admin", "member"]);
});
