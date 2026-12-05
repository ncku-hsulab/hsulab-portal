import { parseAs, parseListOf, schemas } from "@/api/contract";
import { request } from "@/api/client";
import type { components } from "@/api/schema.gen";
import type { Mailbox, MailMessage, MailboxFilter } from "./model";

export const parseMailbox: (value: unknown) => Mailbox = parseAs(schemas.Mailbox);
export const parseMessage: (value: unknown) => MailMessage = parseAs(schemas.MailMessage);
export const getMailboxes = async (signal?: AbortSignal) =>
  parseListOf(schemas.Mailbox)(await request("/mail/mailboxes", { signal }));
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
  return parseAs(schemas.MailPage)(await request(`/mail/messages?${query}`, { signal }));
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
    parseAs(schemas.MailDeletePending)(result);
    return "pending";
  }
  return parseMessage(result);
}
