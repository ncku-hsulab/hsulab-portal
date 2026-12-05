/**
 * The announcement body is a small Markdown subset (paragraphs, lists, **bold**, *italic*,
 * `code`, [links](https://…) and bare URLs). The dashboard renders it to elements, never HTML;
 * here it is checked on the way in and turned into plain text for the inbox, push and email.
 */

const linkPattern = /\[([^\]\n]{1,300})\]\(([^)\s]{1,2000})\)/g;

/** Where a link may point: the web, mail, or a page of this Portal. */
export function safeHref(href: string): boolean {
  if (href.startsWith("/")) return !href.startsWith("//") && !href.startsWith("/\\");
  try {
    return ["https:", "http:", "mailto:"].includes(new URL(href).protocol);
  } catch {
    return false;
  }
}

/** The first link target the body may not use, or null when every link is fine. */
export function unsafeLink(body: string): string | null {
  for (const match of body.matchAll(linkPattern)) if (!safeHref(match[2]!)) return match[2]!;
  return null;
}

/**
 * Plain text: markers removed, a link as its text, or as `text（url）` with `urls` (email, where
 * the reader cannot click a hidden target). Lines and paragraphs are kept.
 */
export function plainText(body: string, { urls = false } = {}): string {
  return body
    .replace(/\r\n?/g, "\n")
    .replace(linkPattern, (_all, text: string, href: string) =>
      urls && text !== href ? `${text}（${href}）` : text,
    )
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "・")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^*\w])[*_]([^*_\n]+)[*_](?=[^*\w]|$)/g, "$1$2")
    .replace(/`([^`\n]+)`/g, "$1")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** A one-paragraph preview of at most `max` characters. */
export function excerpt(body: string, max = 160): string {
  const text = plainText(body).replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}
