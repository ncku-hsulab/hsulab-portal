import type { components } from "@/api/schema.gen";
import { parseAs, schemas } from "@/api/contract";
import { request } from "@/api/client";

/**
 * 管理員 (2026-12-09): who the administrators are. Portal derives them from the signed roster once
 * it exists (lib/admin-roster.ts); before that, from the `admin` role. Changes are signed in the
 * browser and submitted to HsuLab Connect, which Portal learns from (P9).
 */

export type AdminRoster = components["schemas"]["AdminRoster"];
export type AdminRosterPerson = components["schemas"]["AdminRosterPerson"];

const parseRoster = parseAs(schemas.AdminRoster);

export async function loadAdminRoster(signal?: AbortSignal): Promise<AdminRoster> {
  return parseRoster(await request("/admin/admin-roster", { signal }));
}

/** Before the first list: a reminder to an administrator who cannot sign yet (a notification). */
export async function remindAdministrator(userId: string): Promise<void> {
  await request(`/admin/admin-roster/reminders/${userId}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: "{}",
  });
}

/** The cache key every administrator screen shares, so a change shows everywhere at once. */
export const adminRosterKey = ["admin", "admin-roster"] as const;
