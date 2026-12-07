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

/** The old in-app 說明 (/docs, /docs/<topic>), renamed topics included. */
const RENAMED: Record<string, string> = { gateway: "gateway-identity" };

/**
 * Where an old 說明 address now lives on the docs site, or null for any other path. The hash
 * (a section) carries over; the server redirects the same paths (deploy/dashboard.conf).
 */
export function legacyDocsUrl(pathname: string, hash = ""): string | null {
  if (pathname === "/docs" || pathname === "/docs/") return `${DOCS_SITE}/`;
  if (!pathname.startsWith("/docs/")) return null;
  const id = decodeURIComponent(pathname.slice("/docs/".length).split("/")[0] ?? "");
  if (!/^[a-z0-9-]+$/.test(id)) return `${DOCS_SITE}/`;
  return `${DOCS_SITE}/t/${RENAMED[id] ?? id}${hash.startsWith("#") ? hash : ""}`;
}

/** An address outside Portal (the docs site): opened in a new tab, never in the app. */
export const isExternalHref = (href: string) => /^https?:\/\//i.test(href);
