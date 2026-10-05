import { writeFile, stat } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import { readInventoryConfig } from "../../lib/config.ts";
import { createDb } from "../../lib/db.ts";
import { inventoryTick } from "./jobs.ts";

const heartbeat = "/tmp/hsulab-inventory-heartbeat";
if (process.argv.includes("--healthcheck")) {
  const age = await stat(heartbeat)
    .then((file) => Date.now() - file.mtimeMs)
    .catch(() => Infinity);
  process.exit(age < 180_000 ? 0 : 1);
}
const config = readInventoryConfig();
const db = createDb(config.DATABASE_URL);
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
  await db.$disconnect();
}
