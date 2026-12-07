import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Plugin } from "vite";
import {
  docLinkProblems,
  findDocLinks,
  topicOf,
  type DocsSite,
} from "./src/features/docs/validate";

/**
 * The docs live on the docs site (hsulab-docs). These checks, for the tests and the build: every
 * `<DocLink>` in src/ names a topic and anchor that exist there (topics.json). Refresh the list
 * after the docs change: `bun docs-check.ts sync ../../../hsulab-docs/content`.
 */
const src = fileURLToPath(new URL("./src", import.meta.url));
const topicsFile = join(src, "features/docs/topics.json");

function files(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path, pattern);
    return pattern.test(name) ? [path] : [];
  });
}

export const loadDocsSite = (): DocsSite => JSON.parse(readFileSync(topicsFile, "utf8"));

export function docLinkUses() {
  return files(src, /\.tsx?$/).flatMap((path) =>
    findDocLinks(relative(src, path), readFileSync(path, "utf8")),
  );
}

/** Every problem; a list that does not read is one too. */
export function checkDocs(): string[] {
  try {
    return docLinkProblems(loadDocsSite(), docLinkUses());
  } catch (error) {
    return [error instanceof Error ? error.message : String(error)];
  }
}

/** The docs site's ids, anchors and Portal tours, read from its `content/` directory. */
export function readDocsSite(content: string): DocsSite {
  const topics: DocsSite["topics"] = {};
  for (const path of files(content, /\.md$/)) {
    const topic = topicOf(readFileSync(path, "utf8"));
    if (topic) topics[topic.id] = topic.anchors;
  }
  const tours = JSON.parse(readFileSync(join(content, "tours.json"), "utf8")) as Record<
    string,
    { app: string; start: string }
  >;
  return {
    topics: Object.fromEntries(Object.entries(topics).sort(([a], [b]) => a.localeCompare(b))),
    tours: Object.fromEntries(
      Object.entries(tours)
        .filter(([, tour]) => tour.app === "portal")
        .map(([id, tour]) => [id, tour.start])
        .sort(([a], [b]) => a!.localeCompare(b!)),
    ),
  };
}

/** Fails `vite build` on any problem; in dev, logs them and carries on. */
export function docsCheck(): Plugin {
  return {
    name: "hsulab-docs-check",
    buildStart() {
      const problems = checkDocs();
      if (problems.length === 0) return;
      const message = `說明文件連結有 ${problems.length} 個問題：\n${problems.join("\n")}`;
      if (this.meta.watchMode) this.warn(message);
      else this.error(message);
    },
  };
}

// `bun docs-check.ts sync <hsulab-docs content dir>`: refreshes topics.json.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [command, content] = process.argv.slice(2);
  if (command !== "sync" || !content) throw new Error("usage: bun docs-check.ts sync <content>");
  writeFileSync(topicsFile, `${JSON.stringify(readDocsSite(resolve(content)), null, 2)}\n`);
  console.log(`Wrote ${relative(process.cwd(), topicsFile)}`);
}
