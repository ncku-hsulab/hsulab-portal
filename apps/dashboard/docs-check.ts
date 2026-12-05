import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { categories } from "./src/features/docs/content/categories";
import { EMBED_NAMES } from "./src/features/docs/embed-names";
import { createDocsSource } from "./src/features/docs/source";
import { TOUR_IDS } from "./src/features/docs/tours";
import { docsProblems, findDocLinks } from "./src/features/docs/validate";

/**
 * 說明's checks over the files on disk, for the tests and the build: every topic parses, sits in a
 * known category, links only to topics and sections that exist, places only known diagrams and
 * starts only known tours; and every `<DocLink>` in src/ resolves.
 */
const src = fileURLToPath(new URL("./src", import.meta.url));
const content = join(src, "features/docs/content");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

export function loadDocs() {
  const files = Object.fromEntries(
    readdirSync(content)
      .filter((name) => name.endsWith(".md"))
      .map((name) => [`./content/${name}`, readFileSync(join(content, name), "utf8")]),
  );
  return createDocsSource(files, categories);
}

export function docLinkUses() {
  return sourceFiles(src).flatMap((path) =>
    findDocLinks(relative(src, path), readFileSync(path, "utf8")),
  );
}

/** Every problem; a topic that does not parse is one too. */
export function checkDocs(): string[] {
  try {
    return docsProblems(loadDocs(), { embeds: EMBED_NAMES, tours: TOUR_IDS, uses: docLinkUses() });
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

/** Fails `vite build` on any problem; in dev, logs them and carries on. */
export function docsCheck(): Plugin {
  return {
    name: "hsulab-docs-check",
    buildStart() {
      const problems = checkDocs();
      if (problems.length === 0) return;
      const message = `說明有 ${problems.length} 個問題：\n${problems.join("\n")}`;
      if (this.meta.watchMode) this.warn(message);
      else this.error(message);
    },
  };
}
