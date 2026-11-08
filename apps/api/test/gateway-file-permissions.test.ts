import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { writeAtomically } from "../src/features/app-routes/gateway-agent.ts";

test("dynamic files are group-readable; signed private state stays owner-only, including replacements", async () => {
  const root = await mkdtemp(join(tmpdir(), "gateway-mode-"));
  const previous = process.umask(0o077);
  try {
    for (const [name, mode] of [
      ["apps.yaml", 0o640],
      ["last-good.json", 0o600],
      ["access.json", 0o600],
    ] as const) {
      const path = join(root, name);
      for (const contents of ["first", "replacement"]) {
        if (name === "apps.yaml") await writeAtomically(path, contents, mode);
        else await writeAtomically(path, contents);
        assert.equal((await stat(path)).mode & 0o777, mode);
        assert.equal(await readFile(path, "utf8"), contents);
      }
    }
  } finally {
    process.umask(previous);
    await rm(root, { recursive: true, force: true });
  }
});
