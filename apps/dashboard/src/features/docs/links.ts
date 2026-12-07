import { DOCS_SITE } from "./config";

/** Where a DocLink points: a topic id on the docs site, and optionally one of its anchors. */
export type DocTarget = { topic: string; section?: string | undefined };

/**
 * A topic's address on the docs site: `/t/<id>` follows the topic wherever its section is, so
 * Portal only knows ids (docs.test.ts checks them against topics.json).
 */
export function docPath({ topic, section }: DocTarget): string {
  return `${DOCS_SITE}/t/${encodeURIComponent(topic)}${section ? `#${encodeURIComponent(section)}` : ""}`;
}

/** An address outside Portal (the docs site): opened in a new tab, never in the app. */
export const isExternalHref = (href: string) => /^https?:\/\//i.test(href);
