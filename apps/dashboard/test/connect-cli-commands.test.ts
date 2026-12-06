import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cliCommands } from "../src/features/connect/lib/cli-commands";

const checked = readFileSync(join(import.meta.dir, "fixtures/cli-commands.txt"), "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));

test("every command a Connect page shows is in the list hsulab-cli checks", () => {
  for (const command of Object.values(cliCommands)) expect(checked).toContain(command);
});
