import { getAudit } from "@/api/client";
import type { AuditEvent } from "@/api/contract";
import type { CursorList } from "@/hooks/use-cursor-list";

const PAGE = 50;

/**
 * Audit events newest first. The API returns one row beyond the page to say more exist; the
 * last shown row is the cursor for the next page.
 */
export const auditList: CursorList<AuditEvent[], AuditEvent> = {
  queryKey: ["admin", "audit"],
  fetchPage: (cursor, signal) => getAudit(cursor, signal),
  nextCursor: (page) => (page.length > PAGE ? page[PAGE - 1]!.id : null),
  items: (page) => page.slice(0, PAGE),
};
