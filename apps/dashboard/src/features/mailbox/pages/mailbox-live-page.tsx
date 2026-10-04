import { useCallback, useState } from "react";
import { useResource } from "@/hooks/use-resource";
import { queryClient } from "@/lib/query-client";
import { getMailboxes, getMessages, getMessage, changeMail } from "../client";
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
  const [cursor, setCursor] = useState<string>();
  const load = useCallback(
    async (signal: AbortSignal) => {
      return getMessages(filter, cursor, signal);
    },
    [filter, cursor],
  );
  const [resource, reload] = useResource(load, ["mailbox", "messages", filter, cursor ?? null]);
  const [boxes, reloadBoxes] = useResource(getMailboxes, ["mailbox", "mailboxes"]);
  const page = resource.status === "ready" ? resource.value : null;
  const mailboxes = boxes.status === "ready" ? boxes.value : noMailboxes;
  function refresh() {
    reloadBoxes();
    if (cursor) setCursor(undefined);
    else reload();
  }
  return (
    <MailboxPage
      mailboxes={mailboxes}
      initialMessages={page?.items ?? noMessages}
      checkedAt={page?.checkedAt ?? new Date().toISOString()}
      scenario={
        resource.status === "error" || boxes.status === "error"
          ? "error"
          : !page || boxes.status !== "ready"
            ? "loading"
            : "ready"
      }
      onRetry={refresh}
      remote={{
        open: (id) =>
          queryClient.fetchQuery({
            queryKey: ["mailbox", "message", id],
            queryFn: ({ signal }) => getMessage(id, signal),
          }),
        act: changeMail,
        filter: (next) => {
          setCursor(undefined);
          setFilter((current) =>
            JSON.stringify(current) === JSON.stringify(next) ? current : next,
          );
        },
        unread: (id) =>
          mailboxes
            .filter((box) => (id === "all" ? box.kind !== "quarantine" : box.id === id))
            .reduce((sum, box) => sum + box.unread, 0) ?? 0,
        next: page?.nextCursor ? () => setCursor(page.nextCursor!) : undefined,
        refresh,
      }}
    />
  );
}
