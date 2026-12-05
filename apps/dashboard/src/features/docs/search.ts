import { blockText } from "./parse/markdown";
import type { Block, DocTopic } from "./model";
import type { DocsSource } from "./source";

/** One search result: a topic, or one of its sections, with a line to show. */
export type DocHit = {
  topic: string;
  section?: string;
  title: string;
  context: string;
  snippet: string;
};

export interface DocsIndex {
  search(query: string, limit?: number): DocHit[];
}

type Entry = {
  topic: DocTopic;
  section?: string;
  title: string;
  /** Lower-cased text to match. */
  haystack: string;
  /** The original text, for the snippet. */
  body: string;
  weight: number;
};

const fold = (text: string) => text.normalize("NFKC").toLowerCase();

/**
 * A small in-memory index built once from the source: each topic (title, summary, keywords) and
 * each of its sections. Every word of the query must appear; Chinese needs no word splitting,
 * since a query like「權杖」is matched as a substring.
 */
export function createDocsIndex(source: DocsSource): DocsIndex {
  const entries: Entry[] = source.topics().flatMap((topic) => {
    const head = [topic.title, topic.summary, ...topic.keywords].join(" ");
    const quick = topic.quick.map(blockText).join(" ");
    return [
      {
        topic,
        title: topic.title,
        haystack: fold(`${head} ${quick}`),
        body: `${topic.summary} ${quick}`,
        weight: 3,
      },
      ...sectionsOf(topic).map(({ id, title, text }) => ({
        topic,
        section: id,
        title,
        haystack: fold(`${title} ${text}`),
        body: text,
        weight: 1,
      })),
    ];
  });

  return {
    search(query, limit = 20) {
      const words = fold(query).split(/\s+/).filter(Boolean);
      if (words.length === 0) return [];
      return entries
        .filter((entry) => words.every((word) => entry.haystack.includes(word)))
        .map((entry) => ({ entry, score: score(entry, words) }))
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map(({ entry }) => ({
          topic: entry.topic.id,
          section: entry.section,
          title: entry.title,
          context: entry.section ? entry.topic.title : "",
          snippet: snippet(entry.body, words),
        }));
    },
  };
}

function score(entry: Entry, words: string[]) {
  const title = fold(entry.title);
  return words.reduce(
    (total, word) => total + (title.includes(word) ? 10 : 1) * entry.weight,
    title === words.join(" ") ? 50 : 0,
  );
}

/** Each 技術細節 heading with the text up to the next heading. */
function sectionsOf(topic: DocTopic) {
  const out: { id: string; title: string; text: string }[] = [];
  let current: { id: string; title: string; parts: Block[] } | null = null;
  for (const block of topic.details) {
    if (block.kind === "heading") {
      if (current) out.push({ ...current, text: current.parts.map(blockText).join(" ") });
      current = { id: block.id, title: block.text, parts: [] };
    } else current?.parts.push(block);
  }
  if (current) out.push({ ...current, text: current.parts.map(blockText).join(" ") });
  return out;
}

/** About 60 characters around the first match. */
function snippet(text: string, words: string[]) {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = words.map((word) => fold(flat).indexOf(word)).find((index) => index >= 0) ?? 0;
  const start = Math.max(0, at - 20);
  return (
    (start > 0 ? "…" : "") + flat.slice(start, start + 60) + (start + 60 < flat.length ? "…" : "")
  );
}
