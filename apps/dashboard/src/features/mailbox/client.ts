import { record, text, choice, items as array, flag, integer as number } from "@/api/contract";
import { request } from "@/api/client";
import type { components } from "@/api/schema.gen";
import type { Mailbox, MailMessage, MailboxFilter } from "./model";

export function parseMailbox(value: unknown): Mailbox {
  const box = record(value);
  if (!["personal", "shared", "quarantine"].includes(text(box.kind)))
    throw new Error("信箱類型無法讀取。");
  return {
    id: text(box.id),
    label: text(box.label),
    address: text(box.address),
    kind: choice(box.kind, ["personal", "shared", "quarantine"]),
    canManage: flag(box.canManage),
    unread: number(box.unread),
  };
}
export function parseMessage(value: unknown): MailMessage {
  const m = record(value),
    from = record(m.from);
  if (m.parseStatus !== "parsed" && m.parseStatus !== "raw_only")
    throw new Error("信件狀態無法讀取。");
  return {
    id: text(m.id),
    mailboxId: text(m.mailboxId),
    recipient: text(m.recipient),
    from: { name: text(from.name), address: text(from.address) },
    subject: text(m.subject),
    receivedAt: text(m.receivedAt),
    body: text(m.body),
    html: m.html === null || m.html === undefined ? null : text(m.html),
    remoteContentBlocked: flag(m.remoteContentBlocked),
    read: flag(m.read),
    starred: flag(m.starred),
    archived: flag(m.archived),
    trashedAt: m.trashedAt === null ? null : text(m.trashedAt),
    version: number(m.version),
    stateVersion: number(m.stateVersion),
    parseStatus: m.parseStatus,
    attachments: array(m.attachments, (value) => {
      const file = record(value);
      return {
        id: text(file.id),
        filename: text(file.filename),
        mimeType: text(file.mimeType),
        sizeBytes: number(file.sizeBytes),
        available: flag(file.available),
      };
    }),
  };
}
export const getMailboxes = async (signal?: AbortSignal) =>
  array(await request("/mail/mailboxes", { signal }), parseMailbox);
export const getMessage = async (id: string, signal?: AbortSignal) =>
  parseMessage(await request(`/mail/messages/${encodeURIComponent(id)}`, { signal }));
export async function getMessages(
  filter: MailboxFilter,
  before?: string,
  signal?: AbortSignal,
): Promise<components["schemas"]["MailPage"]> {
  const query = new URLSearchParams({
    mailboxId: filter.mailboxId,
    folder: filter.folder,
    query: filter.query,
    unreadOnly: String(filter.unreadOnly),
    ...(before ? { before } : {}),
  });
  const page = record(await request(`/mail/messages?${query}`, { signal }));
  return {
    items: array(page.items, parseMessage),
    nextCursor: page.nextCursor === null ? null : text(page.nextCursor),
    checkedAt: text(page.checkedAt),
  };
}
export async function changeMail(
  message: MailMessage,
  action: string,
): Promise<MailMessage | "pending" | null> {
  const stateKey =
    action === "toggle-read"
      ? "read"
      : action === "toggle-star"
        ? "starred"
        : action === "toggle-archive"
          ? "archived"
          : undefined;
  const endpoint = stateKey ? "/state" : action === "purge" ? "" : `/${action}`;
  const result = await request(`/mail/messages/${encodeURIComponent(message.id)}${endpoint}`, {
    method: stateKey ? "PATCH" : action === "purge" ? "DELETE" : "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(
      stateKey
        ? { version: message.stateVersion, [stateKey]: !message[stateKey] }
        : { version: message.version },
    ),
  });
  if (action === "purge") {
    if (result === undefined) return null;
    if (record(result).pending !== true) throw new Error("無法確認刪除狀態。");
    return "pending";
  }
  return parseMessage(result);
}
