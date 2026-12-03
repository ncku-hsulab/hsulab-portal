import type { components } from "@/api/schema.gen";

/**
 * The sign-in chooser and the guest page talk to Portal without a member session, so they use
 * plain requests: a 401 here means "not signed in as a guest", never "your session ended".
 */

export type SignInInfo = components["schemas"]["GuestSignInInfo"];
export type LinkInfo = components["schemas"]["GuestLinkInfo"];
export type GuestMe = components["schemas"]["GuestMe"];
export type Next = components["schemas"]["GuestNext"];

export type Answer<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; remaining?: number };

async function call<T>(path: string, body?: unknown): Promise<Answer<T>> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method: body === undefined ? "GET" : "POST",
      credentials: "same-origin",
      cache: "no-store",
      headers: {
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    return { ok: false, status: 0, error: "network" };
  }
  const data: unknown = await response.json().catch(() => undefined);
  if (response.ok) return { ok: true, data: data as T };
  const record = (data ?? {}) as { error?: unknown; remaining?: unknown };
  return {
    ok: false,
    status: response.status,
    error: typeof record.error === "string" ? record.error : "unknown",
    ...(typeof record.remaining === "number" && { remaining: record.remaining }),
  };
}

export const guestApi = {
  info: (f: string) => call<SignInInfo>(`/gateway/sign-in?f=${encodeURIComponent(f)}`),
  start: (f: string, email: string) =>
    call<{ ok: true; resendAfter: number }>("/gateway/sign-in/external/start", { f, email }),
  verify: (f: string, code: string, stay: number) =>
    call<Next>("/gateway/sign-in/external/verify", { f, code, stay }),
  link: (token: string) =>
    call<LinkInfo>(`/gateway/sign-in/link?token=${encodeURIComponent(token)}`),
  useLink: (token: string, stay: number) =>
    call<Next>("/gateway/sign-in/external/link", { token, stay }),
  proceed: (f: string, name?: string | null) =>
    call<Next>("/gateway/sign-in/external/continue", { f, ...(name !== undefined && { name }) }),
  request: (f: string, message: string | null) =>
    call<{ ok: true }>("/gateway/sign-in/external/request", { f, message }),
  me: () => call<GuestMe>("/guest/me"),
  signOut: () => call<{ ok: true }>("/guest/sign-out", {}),
};
