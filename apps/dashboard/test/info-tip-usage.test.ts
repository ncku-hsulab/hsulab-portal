import { expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

/**
 * The ⓘ is a prop of the shared components (docs/UI-PATTERNS.md §3): PageHeader, TabIntro,
 * Section, the rows, FieldRow, EditSheet, EmptyState. A feature that imports InfoTip places one
 * by hand, and hand-placed ⓘ drift out of line. Pages and the shell use the components instead.
 */
const src = join(import.meta.dir, "../src");
const allowed = new Set([
  // The shell's top bar draws the page's ⓘ after the pinned title.
  "app/components/phone-nav-bar.tsx",
  // The route detail is still being changed on another branch (Phase B of the 2026-12-04
  // rebuild); it moves to `info` props then.
  "features/catalog/entry-screen.tsx",
]);

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

test("no feature page imports InfoTip directly", () => {
  const offenders = [...files(join(src, "features")), ...files(join(src, "app"))]
    .map((path) => relative(src, path))
    .filter((path) => !allowed.has(path))
    .filter((path) => /components\/info-tip["']/.test(readFileSync(join(src, path), "utf8")));
  expect(offenders).toEqual([]);
});

test("no feature page passes a refresh button to a list", () => {
  const offenders = files(join(src, "features"))
    .map((path) => relative(src, path))
    // 應用路由 is still being changed on another branch (Phase B of the 2026-12-04 rebuild).
    .filter((path) => !path.startsWith("features/catalog/routes-list"))
    .filter((path) => /\bRefreshButton\b/.test(readFileSync(join(src, path), "utf8")));
  expect(offenders).toEqual([]);
});
