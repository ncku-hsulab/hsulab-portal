import { jsonBody, request } from "@/api/client";
import { choice, flag, integer, items, record, text } from "@/api/contract";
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
const emailValues = ["OFF", "OPT_IN", "FORCED"] as const;

/** Query keys under ["notifications"]: a push that arrives refreshes them with the bell. */
export const announcementKeys = {
  all: ["notifications", "announcements"] as const,
  unread: ["notifications", "announcements", "unread"] as const,
  list: (status: "current" | "expired") => ["notifications", "announcements", "list", status],
  detail: (id: string) => ["notifications", "announcements", "detail", id],
  options: ["announcements", "options"] as const,
};

const nullable = <T>(value: unknown, parse: (value: unknown) => T): T | null =>
  value === null || value === undefined ? null : parse(value);
const person = (value: unknown) => {
  const row = record(value);
  return { id: text(row.id), username: text(row.username), displayName: text(row.displayName) };
};
const window = (value: unknown) => {
  const row = record(value);
  return { start: text(row.start), end: text(row.end) };
};

function parseSummary(value: unknown): AnnouncementSummary {
  const row = record(value);
  return {
    id: text(row.id),
    title: text(row.title),
    excerpt: text(row.excerpt),
    category: nullable(row.category, (item) => choice(item, categoryValues)),
    pinned: flag(row.pinned),
    maintenance: nullable(row.maintenance, window),
    expiresAt: nullable(row.expiresAt, text),
    createdAt: text(row.createdAt),
    editedAt: nullable(row.editedAt, text),
    author: nullable(row.author, person),
    mine: flag(row.mine),
    read: flag(row.read),
  };
}

function parseDetail(value: unknown): Announcement {
  const row = record(value);
  const audience = record(row.audience);
  const delivery = record(row.delivery);
  const can = record(row.can);
  return {
    ...parseSummary(row),
    body: text(row.body),
    expired: flag(row.expired),
    audience: {
      all: flag(audience.all),
      roles: items(audience.roles, (item) => {
        const role = record(item);
        return { id: text(role.id), name: text(role.name) };
      }),
      people: items(audience.people, person),
    },
    delivery: {
      push: flag(delivery.push),
      email: choice(delivery.email, emailValues),
      recipients: integer(delivery.recipients),
    },
    can: { edit: flag(can.edit), delete: flag(can.delete) },
  };
}

export async function getAnnouncements(
  status: "current" | "expired",
  signal?: AbortSignal,
): Promise<AnnouncementList> {
  const result = record(
    await request(`/announcements${status === "expired" ? "?status=expired" : ""}`, { signal }),
  );
  return { items: items(result.items, parseSummary), unread: integer(result.unread) };
}

export async function getAnnouncement(id: string, signal?: AbortSignal): Promise<Announcement> {
  return parseDetail(await request(`/announcements/${encodeURIComponent(id)}`, { signal }));
}

export async function getUnreadAnnouncements(signal?: AbortSignal): Promise<number> {
  return integer(record(await request("/announcements/unread-count", { signal })).unread);
}

export async function getAnnouncementOptions(signal?: AbortSignal): Promise<AnnouncementOptions> {
  const result = record(await request("/announcements/options", { signal }));
  const poster = record(result.poster);
  return {
    roles: items(result.roles, (item) => {
      const role = record(item);
      return {
        id: text(role.id),
        key: text(role.key),
        name: text(role.name),
        team: flag(role.team),
        members: integer(role.members),
      };
    }),
    people: items(result.people, person),
    poster: {
      canPost: flag(poster.canPost),
      canForceEmail: flag(poster.canForceEmail),
      canPin: flag(poster.canPin),
      dailyLimit: integer(poster.dailyLimit),
    },
  };
}

export async function getReach(
  audience: Audience,
  signal?: AbortSignal,
): Promise<AnnouncementReach> {
  const result = record(
    await request("/announcements/reach", {
      ...jsonBody("POST", { audience }),
      signal,
      invalidate: false,
    }),
  );
  return {
    recipients: integer(result.recipients),
    emailOptIn: integer(result.emailOptIn),
    emailVerified: integer(result.emailVerified),
    pushOff: integer(result.pushOff),
  };
}

export async function createAnnouncement(
  input: NewAnnouncement,
): Promise<{ id: string; recipients: number }> {
  const result = record(await request("/announcements", jsonBody("POST", input)));
  return { id: text(result.id), recipients: integer(result.recipients) };
}

export async function updateAnnouncement(id: string, patch: AnnouncementPatch): Promise<void> {
  await request(`/announcements/${encodeURIComponent(id)}`, jsonBody("PATCH", patch));
}

export async function getDeletion(id: string): Promise<AnnouncementDeletion> {
  const result = record(await request(`/announcements/${encodeURIComponent(id)}/deletion`));
  return {
    recipients: integer(result.recipients),
    reads: integer(result.reads),
    notifications: integer(result.notifications),
    unread: integer(result.unread),
    pendingDeliveries: integer(result.pendingDeliveries),
  };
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
  const result = record(
    await request("/announcements/read-all", {
      method: "POST",
      headers: { "X-Requested-With": "XMLHttpRequest" },
    }),
  );
  return integer(result.marked);
}
