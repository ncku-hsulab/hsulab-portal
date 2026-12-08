import assert from "node:assert/strict";
import test from "node:test";
import { appSection } from "../src/features/directory/sections.ts";

const admin = { roles: [{ role: { key: "admin" } }] };
const member = { roles: [{ role: { key: "member" } }] };

test("an app without a category is a member's when a person owns it, administrators included", () => {
  assert.equal(appSection({ category: "未分類", owner: member }), "member");
  assert.equal(appSection({ category: "", owner: admin }), "member");
  assert.equal(appSection({ category: "未分類", ownerRole: { key: "lab-team" } }), "member");
});

test("only apps the lab runs itself (no owner, or the admin role) are 未分類", () => {
  assert.equal(appSection({ category: "未分類" }), "uncategorized");
  assert.equal(appSection({ category: null, ownerRole: { key: "admin" } }), "uncategorized");
  assert.equal(appSection({ category: "基礎建設", owner: admin }), "category");
});
