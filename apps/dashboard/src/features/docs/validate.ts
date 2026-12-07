/**
 * The docs site's topic ids and anchors (topics.json, read from hsulab-docs `content/` with
 * `bun docs-check.ts sync <content dir>`), and the checks that every `<DocLink>` resolves there.
 * No app imports, so the build plugin and the tests can load it.
 */

/** A topic id → its `{#anchor}` ids; tours: the Portal tours the docs site starts. */
export type DocsSite = {
  topics: Record<string, string[]>;
  tours: Record<string, string>;
};

/** A `<DocLink topic section>` found in the app's source, with where it is. */
export type DocLinkUse = { file: string; topic: string; section?: string | undefined };

/** Why a link does not resolve on the docs site, or null when it does. */
export function linkProblem(site: DocsSite, use: Omit<DocLinkUse, "file">): string | null {
  const anchors = site.topics[use.topic];
  if (!anchors) return `文件站沒有「${use.topic}」`;
  if (use.section && !anchors.includes(use.section))
    return `「${use.topic}」沒有段落「${use.section}」`;
  return null;
}

/** Every `<DocLink>` that would leave a reader at a dead end; empty when all is well. */
export function docLinkProblems(site: DocsSite, uses: readonly DocLinkUse[]): string[] {
  return uses.flatMap((use) => {
    const problem = linkProblem(site, use);
    return problem ? [`${use.file}：<DocLink>：${problem}`] : [];
  });
}

/**
 * The DocLink uses (`topic` and `section` props) in a source file. Literal props only: a DocLink
 * whose topic is computed is checked where its value comes from, not here.
 */
export function findDocLinks(file: string, code: string): DocLinkUse[] {
  const uses: DocLinkUse[] = [];
  for (const match of code.matchAll(/<DocLink\b([^>]*)>/g)) {
    const props = match[1] ?? "";
    const topic = /\btopic="([^"]+)"/.exec(props)?.[1];
    if (!topic) continue;
    uses.push({ file, topic, section: /\bsection="([^"]+)"/.exec(props)?.[1] });
  }
  return uses;
}

/** A topic file's id and anchors, from its front matter and `{#anchor}` headings. */
export function topicOf(markdown: string): { id: string; anchors: string[] } | null {
  const front = /^---\n([\s\S]*?)\n---/.exec(markdown)?.[1];
  const id = front && /^id:\s*([a-z0-9-]+)\s*$/m.exec(front)?.[1];
  if (!id) return null;
  const anchors = [...markdown.matchAll(/^#{2,6} .*\{#([A-Za-z0-9_-]+)\}\s*$/gm)].map(
    (match) => match[1]!,
  );
  return { id, anchors: [...new Set(anchors)].sort() };
}
