import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { catalog, connectTopics, itTopic } from "../src/features/notifications/catalog.ts";
import { categories, categoryKeys, channelEnabled } from "../src/features/notifications/topics.ts";

const src = fileURLToPath(new URL("../src", import.meta.url));

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "generated") return [];
    if (statSync(path).isDirectory()) return sources(path);
    return path.endsWith(".ts") ? [path] : [];
  });
}
const files = sources(src).map((path) => ({ path, text: readFileSync(path, "utf8") }));

/** Every `export const name = defineTopic({ key: "…"` in the API, by name. */
const defined = new Map<string, string>();
for (const { text } of files)
  for (const match of text.matchAll(/export const (\w+) = defineTopic\(\{\s*key: "([a-z_.]+)"/g))
    defined.set(match[1]!, match[2]!);

test("every topic the API defines or emits is in the catalog (2026-12-09)", () => {
  assert.ok(defined.size >= 40, "the scan finds the topic definitions");
  for (const [name, key] of defined)
    assert.equal(catalog.get(key)?.key, key, `${name} (${key}) is defined but not in the catalog`);
  // notify(client, topic, …): the topic is a defined one by name, or a Connect topic from the
  // bridge's own table (checked below).
  let calls = 0;
  for (const { path, text } of files)
    for (const match of text.matchAll(/\bnotify\(\s*[\w.]+\s*,\s*([\w.]+)\s*,/g)) {
      calls++;
      const topic = match[1]!;
      if (topic === "entry.topic" && path.endsWith("connect-bridge/notify.ts")) continue;
      const key = defined.get(topic);
      assert.ok(key, `${path}: notify() with ${topic}, which is not a defined topic`);
      assert.ok(catalog.has(key), `${path}: ${key} is emitted but not in the catalog`);
    }
  assert.ok(calls >= 40, "the scan finds the notify() calls");
  for (const [key, entry] of connectTopics) {
    assert.equal(entry.topic.key, key);
    assert.equal(catalog.get(key), entry.topic, `Connect topic ${key} is not in the catalog`);
  }
  for (const topic of catalog.values()) {
    assert.ok(topic.label.length >= 2 && topic.label.length <= 10, `${topic.key}: label`);
    assert.ok(categoryKeys.includes(topic.category), `${topic.key}: category`);
  }
});

test("the admin-roster topics are gone", () => {
  for (const key of ["admin.roster_passkey", "connect.admin_key_revoked"]) {
    assert.equal(catalog.has(key), false, key);
    assert.equal(connectTopics.has(key), false, key);
    for (const { path, text } of files)
      assert.ok(!text.includes(`"${key}"`), `${path} still names ${key}`);
  }
});

test("IT notifications are exactly the owner's list (2026-12-09)", () => {
  const it = [...catalog.values()].filter((topic) => itTopic(topic)).map((topic) => topic.key);
  assert.deepEqual(it.sort(), [
    // Infrastructure alerts.
    "alerts.system_alert",
    // New-member and admin onboarding notices.
    "membership.automation_created",
    "membership.automation_revoked",
    // Automation accounts: creation, sign-in, signing.
    "membership.automation_signed",
    "membership.automation_signed_in",
    "membership.user_activated",
    "membership.user_created",
    // Admin security topics.
    "security.api_rate_limited",
    "security.sign_in_blocked_repeat",
    "security.trusted_network_busy",
    // Background job failures.
    "system.background_job_failing",
    "system.delivery_failing",
    "system.gateway_agent_unhealthy",
    "system.gateway_release_held",
    "system.inventory_failed",
    "system.nas_deletion_error",
    "system.nas_sync_error",
  ]);
  // Admin security topics are muted with 背景工作, not with a person's own 安全 notices.
  for (const key of ["api_rate_limited", "sign_in_blocked_repeat", "trusted_network_busy"])
    assert.equal(catalog.get(`security.${key}`)?.category, "system");
});

test("email is off by default in every category (Portal has no calendar category)", () => {
  assert.ok(!categoryKeys.some((key) => /calendar|booking/.test(key)));
  for (const category of categoryKeys) {
    assert.equal(categories[category].defaults.email, false, category);
    assert.equal(channelEnabled(category, "email", undefined), false, category);
    assert.ok(!categories[category].required?.includes("email"), `${category}: email required`);
  }
});

test("the IT switch starts off for everyone but henry753951", () => {
  const sql = readFileSync(
    fileURLToPath(
      new URL(
        "../../../prisma/migrations/202612101300_notification_it_switch/migration.sql",
        import.meta.url,
      ),
    ),
    "utf8",
  );
  assert.match(sql, /ADD COLUMN "itNotifications" BOOLEAN NOT NULL DEFAULT false;/);
  const updates = [...sql.matchAll(/UPDATE "User" SET "itNotifications" = true WHERE (.+);/g)];
  assert.deepEqual(
    updates.map((match) => match[1]),
    [`"username" = 'henry753951'`],
  );
});
