import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { CI_STEPS, validateSteps } from "../../../scripts/ci/steps.ts";

/*
 * Every test file runs in CI (2026-12-09: 20 integration tests had silently never run). A test is
 * run when `bun run ci` names it: a step in scripts/ci/steps.ts, a package.json script those steps
 * call (the parts of `bun run check`), or a file already run that starts it (check-receive.mjs runs
 * check-db-roles.mjs). Unit tests run through globs, so they must live where a glob finds them.
 */

const root = fileURLToPath(new URL("../../../", import.meta.url));
const SKIP = new Set(["node_modules", "dist", "generated", ".git", ".wrangler", ".output"]);

/** Not run on purpose. Each entry says why; removing the files removes the entry. */
const NOT_RUN: Record<string, string> = {};

function files(directory: string): string[] {
  return readdirSync(join(root, directory), { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return [];
    const path = join(directory, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

const all = ["apps", "deploy", "packages", "examples", "scripts"].flatMap((directory) =>
  files(directory),
);

/** Files run as tests by name: integration, end-to-end, security, check and .test.mjs files. */
const named = all.filter(
  (path) =>
    /\.(integration|e2e)\.ts$/.test(path) ||
    /\.security\.mjs$/.test(path) ||
    /\.test\.mjs$/.test(path) ||
    /(^|\/)check-[^/]+\.mjs$/.test(path),
);

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function runFiles(): Set<string> {
  const packageScripts = [root, join(root, "apps/dashboard/")]
    .map((directory) => JSON.parse(readFileSync(join(directory, "package.json"), "utf8")))
    .flatMap((pkg: { scripts?: Record<string, string> }) => Object.values(pkg.scripts ?? {}));
  // Steps and scripts name a file by its path from the root; a file run names a sibling by its name.
  const texts: { text: string; directory: string | null }[] = [
    ...CI_STEPS.map((step) => step.run),
    ...packageScripts,
  ].map((text) => ({ text, directory: null }));
  const run = new Set<string>();
  // A file counts once a step, a script or a file already run mentions it; repeat until stable.
  for (let changed = true; changed;) {
    changed = false;
    for (const path of named) {
      if (run.has(path)) continue;
      const mentioned = texts.some(({ text, directory }) =>
        directory === null
          ? new RegExp(`(^|[\\s/=])${escape(path)}\\b`).test(text)
          : directory === dirname(path) && text.includes(basename(path)),
      );
      if (mentioned) {
        run.add(path);
        texts.push({ text: readFileSync(join(root, path), "utf8"), directory: dirname(path) });
        changed = true;
      }
    }
  }
  return run;
}

test("every integration, security, check and .test.mjs file is run by bun run ci", () => {
  const run = runFiles();
  const missing = named.filter((path) => !run.has(path) && !(path in NOT_RUN));
  assert.deepEqual(missing, [], "add a step to scripts/ci/steps.ts (or a NOT_RUN entry with why)");
  for (const path of Object.keys(NOT_RUN))
    assert.ok(
      named.includes(path) && !run.has(path),
      `${path} is gone or run: remove its NOT_RUN entry`,
    );
});

test("unit tests live where their runner's glob finds them", () => {
  const root_ = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  const dashboard = JSON.parse(readFileSync(join(root, "apps/dashboard/package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  // The globs this test relies on, called by the parts of `bun run check` that CI runs as steps.
  assert.equal(root_.scripts.test, "node --test apps/api/test/*.test.ts");
  assert.equal(dashboard.scripts.test, "bun test");
  assert.ok(root_.scripts.check?.includes("bun run test"));
  assert.ok(root_.scripts.check?.includes("bun run --cwd apps/dashboard test"));
  // `bun test` in apps/dashboard finds every *.test.* below it unless bunfig narrows it.
  assert.ok(
    !all.includes("apps/dashboard/bunfig.toml") ||
      !/\b(root|pathIgnorePatterns)\b/.test(
        readFileSync(join(root, "apps/dashboard/bunfig.toml"), "utf8"),
      ),
    "apps/dashboard/bunfig.toml narrows bun test: extend this check",
  );
  const stray = all.filter(
    (path) =>
      /\.test\.(ts|tsx)$/.test(path) &&
      !/^apps\/api\/test\/[^/]+\.test\.ts$/.test(path) &&
      !path.startsWith("apps/dashboard/"),
  );
  assert.deepEqual(stray, [], "a unit test outside apps/api/test/*.test.ts or apps/dashboard");
});

test("CI runs every part of bun run check, each as its own parallel step", () => {
  const root_ = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    scripts: Record<string, string>;
  };
  const lines = CI_STEPS.flatMap((step) => step.run.split("\n").map((line) => line.trim()));
  const parts = root_.scripts.check?.split(" && ") ?? [];
  assert.ok(parts.length > 1);
  for (const part of parts) assert.ok(lines.includes(part), `no CI step runs "${part}"`);
});

test("CI steps can run in parallel: unique names, known needs, a database each", () => {
  validateSteps(CI_STEPS);
});

test("CI rejects dependency cycles before launching any checks", () => {
  assert.throws(
    () => validateSteps([{ name: "build", dbs: [], env: {}, run: "", needs: ["build"] }]),
    /Circular dependencies/,
  );
});
