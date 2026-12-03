import { jsonBody, request } from "@/api/client";
import type { components } from "@/api/schema.gen";

/** 外部人員 of a route: settings, patterns, the guest list and access requests. */

export type RouteExternals = components["schemas"]["RouteExternals"];
export type ExternalSettings = components["schemas"]["ExternalSettings"];
export type RouteGuest = components["schemas"]["RouteGuest"];
export type RouteAccessRequest = components["schemas"]["RouteAccessRequest"];
export type GuestFilter = "all" | "active" | "expiring" | "expired" | "revoked";

const base = (id: string) => `/admin/app-routes/${encodeURIComponent(id)}`;

// The server's contract is generated from the same schemas; these pages trust its shapes.
export const loadExternals = async (id: string, signal: AbortSignal) =>
  (await request(`${base(id)}/externals`, { signal })) as RouteExternals;
export const saveExternalSettings = async (id: string, settings: ExternalSettings) =>
  (await request(`${base(id)}/externals`, jsonBody("PUT", settings))) as RouteExternals;
export const addPattern = async (
  id: string,
  input: { effect: "ALLOW" | "DENY"; pattern: string; note?: string | null },
) => (await request(`${base(id)}/externals/patterns`, jsonBody("POST", input))) as RouteExternals;
export const removePattern = async (id: string, patternId: string) =>
  (await request(
    `${base(id)}/externals/patterns/${encodeURIComponent(patternId)}/delete`,
    jsonBody("POST", {}),
  )) as RouteExternals;

export const loadGuests = async (id: string, status: GuestFilter, signal: AbortSignal) =>
  ((await request(`${base(id)}/guests?status=${status}`, { signal })) as { items: RouteGuest[] })
    .items;
export const addGuests = async (
  id: string,
  input: { emails: string[]; expiresAt: string | null; notify: boolean; note?: string | null },
) =>
  (await request(`${base(id)}/guests`, jsonBody("POST", input))) as {
    added: string[];
    existing: string[];
    invalid: string[];
    members: string[];
  };
export const updateGuest = (id: string, grantId: string, input: { expiresAt?: string | null }) =>
  request(`${base(id)}/guests/${encodeURIComponent(grantId)}`, jsonBody("PATCH", input));
export const guestAction = (
  id: string,
  grantId: string,
  action: "revoke" | "restore" | "sessions/revoke" | "delete",
) => request(`${base(id)}/guests/${encodeURIComponent(grantId)}/${action}`, jsonBody("POST", {}));

export const loadRequests = async (id: string, signal: AbortSignal) =>
  ((await request(`${base(id)}/access-requests`, { signal })) as { items: RouteAccessRequest[] })
    .items;
export const decideRequest = (
  id: string,
  requestId: string,
  decision: "approve" | "decline",
  expiresAt?: string | null,
) =>
  request(
    `${base(id)}/access-requests/${encodeURIComponent(requestId)}/${decision}`,
    jsonBody("POST", decision === "approve" && expiresAt !== undefined ? { expiresAt } : {}),
  );

export const externalErrors: Record<string, string> = {
  invalid_pattern: "格式不對，例如 *@ncku.edu.tw、*@*.edu.tw 或一個 email。",
  too_broad: "範圍太大，至少要有兩段網域，例如 *@ncku.edu.tw。",
  pattern_exists: "這條規則已經在清單中。",
  too_many_patterns: "最多 100 條規則。",
  invalid_expiry: "期限要在未來。",
  guests_not_configured: "伺服器尚未設定外部人員登入。",
};
