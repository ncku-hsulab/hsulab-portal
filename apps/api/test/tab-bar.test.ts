import assert from "node:assert/strict";
import test from "node:test";
import { tabBarOf, tabBarSchema, tabBarUpdateSchema } from "../src/features/tab-bar/tabs.ts";

test("tab bar: four different allowed tabs per context, or none for the default", () => {
  const ok = (body: unknown) => tabBarUpdateSchema.safeParse(body).success;
  assert.equal(ok({ context: "workspace", tabs: ["/account", "/", "/mailbox", "/connect"] }), true);
  assert.equal(ok({ context: "workspace", tabs: [] }), true);
  assert.equal(ok({ context: "console", tabs: ["/admin", "/", "/status", "/docs"] }), true);
  // Not three, not five, no repeats.
  assert.equal(ok({ context: "workspace", tabs: ["/account", "/", "/mailbox"] }), false);
  assert.equal(
    ok({ context: "workspace", tabs: ["/account", "/", "/mailbox", "/connect", "/docs"] }),
    false,
  );
  assert.equal(ok({ context: "workspace", tabs: ["/", "/", "/mailbox", "/connect"] }), false);
  // 帳號安全 is part of 個人; console pages are not workspace tabs; nothing else may pass.
  assert.equal(ok({ context: "workspace", tabs: ["/security", "/", "/mailbox", "/docs"] }), false);
  assert.equal(ok({ context: "workspace", tabs: ["/admin", "/", "/mailbox", "/docs"] }), false);
  assert.equal(
    ok({ context: "workspace", tabs: ["javascript:x", "/", "/mailbox", "/docs"] }),
    false,
  );
  assert.equal(ok({ context: "other", tabs: [] }), false);
  assert.equal(ok({ context: "workspace", tabs: [], extra: true }), false);
});

test("tab bar: a stored choice that is no longer valid reads as the default", () => {
  assert.deepEqual(
    tabBarOf({
      workspaceTabs: ["/docs", "/", "/status", "/account"],
      consoleTabs: ["/admin", "/gone", "/status", "/docs"],
    }),
    { workspace: ["/docs", "/", "/status", "/account"], console: [] },
  );
  assert.equal(
    tabBarSchema.safeParse(tabBarOf({ workspaceTabs: [], consoleTabs: [] })).success,
    true,
  );
});
