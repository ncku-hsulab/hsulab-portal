import { writeFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { readInventoryConfig } from "../../lib/config.ts";
import { createDb } from "../../lib/db.ts";
import { heartbeat } from "./heartbeat.ts";
import { inventoryTick } from "./jobs.ts";
import { rosterAnchor, watchActiveRoster } from "../../lib/admin-roster.ts";

const config = readInventoryConfig();
const db = createDb(config.DATABASE_URL);
// The GitHub admin team follows the administrator rule (lib/admin-roster.ts), so this process loads
// the roster too, before any tick. It has no bus, so it refreshes on a short poll.
const stopRoster = await watchActiveRoster(db, {
  anchor: rosterAnchor(config.PUBLIC_ORIGIN ?? ""),
  topic: "inventory-roster",
  fallbackMs: 10_000,
});
const controller = new AbortController();
process.once("SIGTERM", () => controller.abort());
process.once("SIGINT", () => controller.abort());
try {
  while (!controller.signal.aborted) {
    try {
      await inventoryTick(db, config, controller.signal);
      await writeFile(heartbeat, "ok\n", { mode: 0o600 });
    } catch {
      // Credentials and provider/DB payloads never enter process logs.
      process.stderr.write("Inventory worker could not complete a tick\n");
    }
    await setTimeout(15_000, undefined, { signal: controller.signal }).catch(() => undefined);
  }
} finally {
  stopRoster();
  await db.$disconnect();
}
