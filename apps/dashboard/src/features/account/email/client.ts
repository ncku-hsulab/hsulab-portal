import { jsonBody, request } from "@/api/client";
import { record, text } from "@/api/contract";

/** A change waiting for the new address to confirm. */
export type PendingEmail = { email: string; expiresAt: string };
export type LinkPreview = { username: string; email: string; expiresAt: string };

function parsePending(value: unknown): PendingEmail | null {
  const pending = record(value).pending;
  if (pending === null) return null;
  const item = record(pending);
  return { email: text(item.email), expiresAt: text(item.expiresAt) };
}
function parseStarted(value: unknown): PendingEmail {
  const item = record(value);
  return { email: text(item.email), expiresAt: text(item.expiresAt) };
}

/** The owner's open request from this session (to resume the code step). */
export async function getMyPendingEmail(signal?: AbortSignal) {
  return parsePending(await request("/me/email", { signal }));
}
/** Needs a recent verification; mails a code to the new address. */
export async function startMyEmailChange(email: string) {
  return parseStarted(
    await request("/me/email", { ...jsonBody("POST", { email }), invalidate: false }),
  );
}
export async function verifyMyEmailChange(code: string): Promise<string> {
  return text(record(await request("/me/email/verify", jsonBody("POST", { code }))).email);
}

export async function getUserPendingEmail(userId: string, signal?: AbortSignal) {
  return parsePending(
    await request(`/admin/users/${encodeURIComponent(userId)}/email`, { signal }),
  );
}
/** Administrators: mails a confirmation link; nothing changes until the recipient confirms. */
export async function startUserEmailChange(userId: string, email: string) {
  return parseStarted(
    await request(`/admin/users/${encodeURIComponent(userId)}/email`, {
      ...jsonBody("POST", { email }),
      invalidate: false,
    }),
  );
}

export async function previewEmailLink(token: string): Promise<LinkPreview> {
  const item = record(
    await request("/email-change/preview", { ...jsonBody("POST", { token }), invalidate: false }),
  );
  return {
    username: text(item.username),
    email: text(item.email),
    expiresAt: text(item.expiresAt),
  };
}
export async function confirmEmailLink(token: string): Promise<string> {
  return text(
    record(
      await request("/email-change/confirm", { ...jsonBody("POST", { token }), invalidate: false }),
    ).email,
  );
}
