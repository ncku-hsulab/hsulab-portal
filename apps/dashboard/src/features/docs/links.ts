import { DOCS_BASE } from "./config";
import type { DocTarget, DocTopic } from "./model";

/** `doc:topic#section` in a topic's Markdown. */
const DOC_SCHEME = "doc:";

export const isDocHref = (href: string) => href.startsWith(DOC_SCHEME);

export function parseDocHref(href: string): DocTarget | null {
  if (!isDocHref(href)) return null;
  const [topic = "", section] = href.slice(DOC_SCHEME.length).split("#");
  return topic ? { topic, section: section || undefined } : null;
}

/** The app path of a topic (and section). */
export function docPath({ topic, section }: DocTarget): string {
  return `${DOCS_BASE}/${encodeURIComponent(topic)}${section ? `#${section}` : ""}`;
}

/** Why a target does not resolve, or null when it does. */
export function targetProblem(
  target: DocTarget,
  topic: (id: string) => DocTopic | undefined,
): string | null {
  const found = topic(target.topic);
  if (!found) return `沒有「${target.topic}」這個說明`;
  if (
    target.section &&
    target.section !== "quick" &&
    target.section !== "details" &&
    !found.sections.some((section) => section.id === target.section)
  )
    return `「${target.topic}」沒有段落「${target.section}」`;
  return null;
}

/** The topic id and section of a docs path, e.g. /docs/tokens#compare. */
export function readDocPath(pathname: string, hash = ""): DocTarget | null {
  if (pathname !== DOCS_BASE && !pathname.startsWith(`${DOCS_BASE}/`)) return null;
  const rest = pathname.slice(DOCS_BASE.length + 1);
  if (!rest) return null;
  return {
    topic: decodeURIComponent(rest.split("/")[0] ?? ""),
    section: hash.slice(1) || undefined,
  };
}
