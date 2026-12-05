/**
 * 說明: the data every part of the docs agrees on. Plain types, no React and no app imports, so
 * the parser, the search index, the renderer and the checks can each be replaced on their own.
 * The website's `features/docs/model.ts` is the same file.
 */

import { AUDIENCES } from "./config";

export { AUDIENCES };
/** Who a topic is written for (config.ts); a label and a search filter, never an access rule. */
export type Audience = (typeof AUDIENCES)[number];

/** A category from `content/categories.ts`: the one closed list a topic must belong to. */
export type DocCategory = { id: string; title: string; summary: string };

/** A topic file's front matter, after validation. */
export type DocMeta = {
  id: string;
  title: string;
  category: string;
  /** One line for lists and search results. */
  summary: string;
  audience: Audience[];
  /** App paths whose pages link here ("相關頁面"). */
  routes: string[];
  /** Step-by-step tours this topic can start (「帶我做一次」). */
  tours: string[];
  /** Other topic ids, shown under 「相關說明」. */
  related: string[];
  /** Extra search words (English names, abbreviations). */
  keywords: string[];
  /** Something here is approved but not released yet: the page says so. */
  preview: boolean;
};

export type Inline =
  | { kind: "text"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "code"; text: string }
  | { kind: "link"; href: string; children: Inline[] };

export type Block =
  | { kind: "heading"; id: string; text: string }
  | { kind: "paragraph"; content: Inline[] }
  | { kind: "list"; ordered: boolean; items: Inline[][] }
  | { kind: "code"; language: string; title: string; text: string }
  | { kind: "table"; head: Inline[][]; rows: Inline[][][] }
  | { kind: "callout"; tone: "note" | "warn"; content: Inline[] }
  | { kind: "embed"; name: string };

/** A deep-link target inside a topic: either layer, or a heading in 技術細節. */
export type DocSection = { id: string; title: string };

export type DocTopic = DocMeta & {
  /** 「快速理解」: what it is, when to use it, what happens. */
  quick: Block[];
  /** 「技術細節」: how it works, settings, limits. Its headings are the deep-link sections. */
  details: Block[];
  sections: DocSection[];
  /** Plain text of the whole topic, for search. */
  text: string;
};

/** The two layers' own anchors; every topic has both. */
export const QUICK = "quick";
export const DETAILS = "details";

/** Where a DocLink points: a topic, and optionally one of its sections. */
export type DocTarget = { topic: string; section?: string };
