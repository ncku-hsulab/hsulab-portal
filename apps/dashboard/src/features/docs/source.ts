import type { DocCategory, DocTopic } from "./model";
import { parseTopic } from "./parse/topic";

/**
 * Where topics come from. The pages, the search index and the checks read through this, so the
 * files could move to an API or a CMS without touching them.
 */
export interface DocsSource {
  categories(): readonly DocCategory[];
  /** Every topic, in category order, then by the order of the category's `topics`. */
  topics(): readonly DocTopic[];
  topic(id: string): DocTopic | undefined;
}

export type CategoryList = readonly (DocCategory & { topics?: readonly string[] })[];

/** A source over topic files already in memory: path → Markdown. */
export function createDocsSource(
  files: Record<string, string>,
  categories: CategoryList,
): DocsSource {
  const parsed = Object.entries(files).map(([file, source]) => parseTopic(file, source));
  const rank = (topic: DocTopic) => {
    const category = categories.findIndex((entry) => entry.id === topic.category);
    const order = categories[category]?.topics?.indexOf(topic.id) ?? -1;
    return [category < 0 ? categories.length : category, order < 0 ? 999 : order] as const;
  };
  const topics = [...parsed].sort((a, b) => {
    const [ca, oa] = rank(a);
    const [cb, ob] = rank(b);
    return ca - cb || oa - ob || a.title.localeCompare(b.title, "zh-Hant");
  });
  const byId = new Map(topics.map((topic) => [topic.id, topic]));
  return {
    categories: () => categories,
    topics: () => topics,
    topic: (id) => byId.get(id),
  };
}
