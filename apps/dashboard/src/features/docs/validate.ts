import { blockLinks } from "./parse/markdown";
import { isDocHref, parseDocHref, targetProblem } from "./links";
import type { DocTarget } from "./model";
import type { DocsSource } from "./source";

/** A `<DocLink topic section>` found in the app's source, with where it is. */
export type DocLinkUse = DocTarget & { file: string };

/**
 * Everything that would leave a reader at a dead end: a topic in an unknown category, a broken
 * link (in a topic or in the app), an embed or a tour that does not exist. Empty when all is well.
 * The tests and the build both run it.
 */
export function docsProblems(
  source: DocsSource,
  known: { embeds: readonly string[]; tours: readonly string[]; uses?: readonly DocLinkUse[] },
): string[] {
  const problems: string[] = [];
  const categories = new Set(source.categories().map((category) => category.id));
  const lookup = (id: string) => source.topic(id);
  for (const topic of source.topics()) {
    const at = `${topic.id}.md`;
    if (!categories.has(topic.category)) problems.push(`${at}：不認得的分類「${topic.category}」`);
    for (const id of topic.related)
      if (!lookup(id)) problems.push(`${at}：related 的「${id}」不存在`);
    for (const id of topic.tours)
      if (!known.tours.includes(id)) problems.push(`${at}：沒有導覽「${id}」`);
    for (const block of [...topic.quick, ...topic.details])
      if (block.kind === "embed" && !known.embeds.includes(block.name))
        problems.push(`${at}：沒有圖或區塊「::${block.name}」`);
    for (const href of blockLinks([...topic.quick, ...topic.details])) {
      if (!isDocHref(href)) continue;
      const target = parseDocHref(href);
      const problem = target ? targetProblem(target, lookup) : "連結格式不對";
      if (problem) problems.push(`${at}：${href}：${problem}`);
    }
  }
  for (const use of known.uses ?? []) {
    const problem = targetProblem(use, lookup);
    if (problem) problems.push(`${use.file}：<DocLink>：${problem}`);
  }
  for (const category of source.categories())
    if (!source.topics().some((topic) => topic.category === category.id))
      problems.push(`分類「${category.id}」沒有任何說明`);
  return problems;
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
