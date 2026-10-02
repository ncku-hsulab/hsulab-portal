/**
 * Preview-only shapes for the mailbox draft. These are not the API contract: the main agent
 * defines that from the OpenAPI pipeline once mailbox ACL and storage are decided.
 */

export type MailboxKind = "shared" | "personal" | "quarantine";

export type PreviewMailbox = {
  id: string;
  label: string;
  address: string;
  kind: MailboxKind;
  /** Synthetic capability for UI review; real capabilities come from the API's ACL. */
  canManage: boolean;
};

export type PreviewAttachment = {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  /** False when the raw message was kept but parsing could not extract this part. */
  available: boolean;
};

export type PreviewMessage = {
  id: string;
  mailboxId: string;
  /** Envelope RCPT TO as received, including any +tag. */
  recipient: string;
  from: { name: string; address: string };
  subject: string;
  receivedAt: string;
  /** Plain text only; real HTML is sanitized on the server before it reaches the reader. */
  body: string;
  attachments: PreviewAttachment[];
  remoteContentBlocked: boolean;
  read: boolean;
  starred: boolean;
  archived: boolean;
  trashedAt: string | null;
};

export type Folder = "inbox" | "starred" | "archive" | "trash";
export const ALL_MAILBOXES = "all";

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

function inFolder(message: PreviewMessage, folder: Folder) {
  if (folder === "trash") return message.trashedAt !== null;
  if (message.trashedAt !== null) return false;
  if (folder === "archive") return message.archived;
  if (folder === "starred") return message.starred;
  return !message.archived;
}

/** "All" covers the regular mailboxes; quarantine is only listed when picked on its own. */
function inMailbox(message: PreviewMessage, mailboxId: string, mailboxes: PreviewMailbox[]) {
  if (mailboxId !== ALL_MAILBOXES) return message.mailboxId === mailboxId;
  return mailboxes.some((box) => box.id === message.mailboxId && box.kind !== "quarantine");
}

/** Metadata search only (sender, recipient, subject), matching the planned first version. */
function matchesQuery(message: PreviewMessage, query: string) {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [message.from.name, message.from.address, message.recipient, message.subject].some(
    (field) => field.toLowerCase().includes(needle),
  );
}

export function filterMessages(
  messages: PreviewMessage[],
  mailboxes: PreviewMailbox[],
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

export function unreadCount(
  messages: PreviewMessage[],
  mailboxes: PreviewMailbox[],
  mailboxId: string,
) {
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
