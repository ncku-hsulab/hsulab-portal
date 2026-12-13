import { useState } from "react";
import { useCursorList } from "@/hooks/use-cursor-list";
import { useResource } from "@/hooks/use-resource";
import { queryClient } from "@/lib/query-client";
import { getMailboxes, getMessage, changeMail } from "../client";
import { messageList } from "../messages-query";
import type { Mailbox, MailMessage, MailboxFilter } from "../model";
import { MailboxPage } from "./mailbox-page";

const noMailboxes: Mailbox[] = [];
const noMessages: MailMessage[] = [];

export function MailboxLivePage() {
  const [filter, setFilter] = useState<MailboxFilter>({
    mailboxId: "all",
    folder: "inbox",
    query: "",
    unreadOnly: false,
  });
  // Older messages are appended as the list is read; a new filter starts from the newest.
  const list = useCursorList(messageList(filter));
  const [boxes, reloadBoxes] = useResource(getMailboxes, ["mailbox", "mailboxes"]);
  const first = list.pages?.[0];
  const mailboxes = boxes.status === "ready" ? boxes.value : noMailboxes;
  function refresh() {
    reloadBoxes();
    list.reload();
  }
  return (
    <MailboxPage
      mailboxes={mailboxes}
      initialMessages={list.status === "ready" ? list.items : noMessages}
      checkedAt={first?.checkedAt ?? new Date().toISOString()}
      scenario={
        list.status === "error" || boxes.status === "error"
          ? "error"
          : list.status !== "ready" || boxes.status !== "ready"
            ? "loading"
            : "ready"
      }
      onRetry={refresh}
      remote={{
        open: (id) =>
          queryClient.fetchQuery({
            queryKey: ["mailbox", "message", id],
            queryFn: ({ signal }) => getMessage(id, signal),
            // A message body is private reading: kept 5 minutes, not the session's hour.
            gcTime: 5 * 60_000,
          }),
        act: async (message, action) => {
          const result = await changeMail(message, action);
          // A row can move without ever opening its reader. Do not reuse a cached
          // stateVersion for that message or an old page when switching folders.
          if (action === "toggle-archive") {
            void queryClient.invalidateQueries({
              queryKey: ["mailbox", "message", message.id],
              refetchType: "none",
            });
            void queryClient.invalidateQueries({
              queryKey: ["mailbox", "messages"],
              refetchType: "none",
            });
          }
          return result;
        },
        filter: (next) =>
          setFilter((current) =>
            JSON.stringify(current) === JSON.stringify(next) ? current : next,
          ),
        unread: (id) =>
          mailboxes
            .filter((box) => (id === "all" ? box.kind !== "quarantine" : box.id === id))
            .reduce((sum, box) => sum + box.unread, 0) ?? 0,
        more: {
          hasMore: list.hasMore,
          status: list.more,
          load: list.loadMore,
          retry: list.retryMore,
        },
        refresh,
        refreshing: list.refreshing || (boxes.status === "ready" && boxes.refreshing),
      }}
    />
  );
}
