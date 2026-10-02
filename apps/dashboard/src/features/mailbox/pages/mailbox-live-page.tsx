import { useCallback, useState } from "react";
import { useResource } from "@/hooks/use-resource";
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
      const [mailboxes, page] = await Promise.all([
        getMailboxes(signal),
        getMessages(filter, cursor, signal),
      ]);
      return { mailboxes, page, key: JSON.stringify([filter, cursor]) };
    },
    [filter, cursor],
  );
  const [resource, reload] = useResource(load);
  const value =
    resource.status === "ready" && resource.value.key === JSON.stringify([filter, cursor])
      ? resource.value
      : null;
  return (
    <MailboxPage
      mailboxes={value?.mailboxes ?? noMailboxes}
      initialMessages={value?.page.items ?? noMessages}
      checkedAt={value?.page.checkedAt ?? new Date().toISOString()}
      scenario={resource.status === "error" ? "error" : !value ? "loading" : "ready"}
      onRetry={reload}
      remote={{
        open: getMessage,
        act: changeMail,
        filter: (next) => {
          setCursor(undefined);
          setFilter((current) =>
            JSON.stringify(current) === JSON.stringify(next) ? current : next,
          );
        },
        unread: (id) =>
          value?.mailboxes
            .filter((box) => (id === "all" ? box.kind !== "quarantine" : box.id === id))
            .reduce((sum, box) => sum + box.unread, 0) ?? 0,
        next: value?.page.nextCursor ? () => setCursor(value.page.nextCursor!) : undefined,
        refresh: () => {
          setCursor(undefined);
          reload();
        },
      }}
    />
  );
}
