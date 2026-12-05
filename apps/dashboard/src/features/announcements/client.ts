import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type AnnouncementSummary = components["schemas"]["AnnouncementSummary"];
export type Announcement = components["schemas"]["Announcement"];
export type AnnouncementList = components["schemas"]["AnnouncementList"];
export type AnnouncementOptions = components["schemas"]["AnnouncementOptions"];
export type AnnouncementReach = components["schemas"]["AnnouncementReach"];
export type AnnouncementDeletion = components["schemas"]["AnnouncementDeletion"];
export type NewAnnouncement = components["schemas"]["CreateAnnouncement"];
export type AnnouncementPatch = components["schemas"]["UpdateAnnouncement"];
export type Audience = components["schemas"]["AnnouncementAudience"];
export type Category = NonNullable<AnnouncementSummary["category"]>;
export type EmailMode = Announcement["delivery"]["email"];

export const categoryValues = ["UPDATE", "FEATURE", "NEW_APP", "MAINTENANCE", "REQUEST"] as const;

/** Query keys under ["notifications"]: a push that arrives refreshes them with the bell. */
export const announcementKeys = {
  all: ["notifications", "announcements"] as const,
  unread: ["notifications", "announcements", "unread"] as const,
  list: (status: "current" | "expired") => ["notifications", "announcements", "list", status],
  detail: (id: string) => ["notifications", "announcements", "detail", id],
  options: ["announcements", "options"] as const,
};

const parseDetail = parseAs(schemas.Announcement);
const parseList = parseAs(schemas.AnnouncementList);
const parseUnread = parseAs(schemas.AnnouncementUnread);
const parseOptions = parseAs(schemas.AnnouncementOptions);
const parseReach = parseAs(schemas.AnnouncementReach);
const parseCreated = parseAs(schemas.AnnouncementCreated);
const parseDeletion = parseAs(schemas.AnnouncementDeletion);
const parseMarked = parseAs(schemas.AnnouncementsMarked);

export async function getAnnouncements(
  status: "current" | "expired",
  signal?: AbortSignal,
): Promise<AnnouncementList> {
  return parseList(
    await request(`/announcements${status === "expired" ? "?status=expired" : ""}`, { signal }),
  );
}

export async function getAnnouncement(id: string, signal?: AbortSignal): Promise<Announcement> {
  return parseDetail(await request(`/announcements/${encodeURIComponent(id)}`, { signal }));
}

export async function getUnreadAnnouncements(signal?: AbortSignal): Promise<number> {
  return parseUnread(await request("/announcements/unread-count", { signal })).unread;
}

export async function getAnnouncementOptions(signal?: AbortSignal): Promise<AnnouncementOptions> {
  return parseOptions(await request("/announcements/options", { signal }));
}

export async function getReach(
  audience: Audience,
  signal?: AbortSignal,
): Promise<AnnouncementReach> {
  return parseReach(
    await request("/announcements/reach", {
      ...jsonBody("POST", { audience }),
      signal,
      invalidate: false,
    }),
  );
}

export async function createAnnouncement(
  input: NewAnnouncement,
): Promise<{ id: string; recipients: number }> {
  return parseCreated(await request("/announcements", jsonBody("POST", input)));
}

export async function updateAnnouncement(id: string, patch: AnnouncementPatch): Promise<void> {
  await request(`/announcements/${encodeURIComponent(id)}`, jsonBody("PATCH", patch));
}

export async function getDeletion(id: string): Promise<AnnouncementDeletion> {
  return parseDeletion(await request(`/announcements/${encodeURIComponent(id)}/deletion`));
}

export async function deleteAnnouncement(id: string): Promise<void> {
  await request(`/announcements/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "X-Requested-With": "XMLHttpRequest" },
  });
}

export async function markAnnouncementRead(id: string): Promise<void> {
  await request(`/announcements/${encodeURIComponent(id)}/read`, {
    method: "POST",
    headers: { "X-Requested-With": "XMLHttpRequest" },
    invalidate: false,
  });
}

export async function markAllAnnouncementsRead(): Promise<number> {
  return parseMarked(
    await request("/announcements/read-all", {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    }),
  ).marked;
}
