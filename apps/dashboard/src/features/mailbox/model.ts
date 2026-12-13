import type { components } from "@/api/schema.gen";

export type Mailbox = components["schemas"]["Mailbox"];
export type MailboxKind = Mailbox["kind"];
export type MailMessage = components["schemas"]["MailMessage"];
export type MailAttachment = components["schemas"]["MailAttachment"];

export type Folder = "inbox" | "starred" | "archive" | "trash";
export const ALL_MAILBOXES = "all";

/** A notification's link to one message: /mailbox/m/<id>. */
export function linkedMessageId(pathname: string): string | null {
  const id = /^\/mailbox\/m\/([0-9a-f-]{36})\/?$/i.exec(pathname)?.[1];
  return id ? id.toLowerCase() : null;
}

export type MailboxFilter = {
  mailboxId: string;
  folder: Folder;
  query: string;
  unreadOnly: boolean;
};

export const folderLabel: Record<Folder, string> = {
  inbox: "收件匣",
  starred: "已加星號",
  archive: "封存",
  trash: "垃圾桶",
};

export function inFolder(message: MailMessage, folder: Folder) {
  if (folder === "trash") return message.trashedAt !== null;
  if (message.trashedAt !== null) return false;
  if (folder === "archive") return message.archived;
  if (folder === "starred") return message.starred;
  return !message.archived;
}

/** "All" covers the regular mailboxes; quarantine is only listed when picked on its own. */
function inMailbox(message: MailMessage, mailboxId: string, mailboxes: Mailbox[]) {
  if (mailboxId !== ALL_MAILBOXES) return message.mailboxId === mailboxId;
  return mailboxes.some((box) => box.id === message.mailboxId && box.kind !== "quarantine");
}

/** Metadata search only (sender, recipient, subject), matching the planned first version. */
function matchesQuery(message: MailMessage, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [message.from.name, message.from.address, message.recipient, message.subject].some(
    (field) => field.toLowerCase().includes(needle),
  );
}

export function filterMessages(
  messages: MailMessage[],
  mailboxes: Mailbox[],
  filter: MailboxFilter,
) {
  return messages
    .filter(
      (message) =>
        inMailbox(message, filter.mailboxId, mailboxes) &&
        inFolder(message, filter.folder) &&
        (!filter.unreadOnly || !message.read) &&
        matchesQuery(message, filter.query),
    )
    .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
}

export function unreadCount(messages: MailMessage[], mailboxes: Mailbox[], mailboxId: string) {
  return messages.filter(
    (message) =>
      !message.read &&
      !message.archived &&
      message.trashedAt === null &&
      inMailbox(message, mailboxId, mailboxes),
  ).length;
}

export function trashExpiresAt(trashedAt: string) {
  return new Date(Date.parse(trashedAt) + 30 * 24 * 60 * 60 * 1000).toISOString();
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
