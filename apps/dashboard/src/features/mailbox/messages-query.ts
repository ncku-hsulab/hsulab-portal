import type { components } from "@/api/schema.gen";
import type { CursorList } from "@/hooks/use-cursor-list";
import { getMessages } from "./client";
import type { MailboxFilter, MailMessage } from "./model";

type MailPage = components["schemas"]["MailPage"];

/** One folder view, 50 messages per page, older pages appended as the list is read. */
export function messageList(filter: MailboxFilter): CursorList<MailPage, MailMessage> {
  return {
    queryKey: ["mailbox", "messages", filter],
    fetchPage: (cursor, signal) => getMessages(filter, cursor, signal),
    nextCursor: (page) => page.nextCursor,
    items: (page) => page.items,
  };
}
