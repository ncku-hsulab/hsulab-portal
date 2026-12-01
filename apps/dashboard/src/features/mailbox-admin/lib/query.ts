import type { AdminMailbox, MailboxAdminOverview, MailboxKind } from "../client";

/** 信箱管理's toolbar state in the URL (`?q=office&kind=shared&state=off&sort=messages`). */
export type MailboxQuery = {
  q: string;
  kind: "all" | MailboxKind;
  state: "all" | "on" | "off";
  sort: "name" | "address" | "messages";
};
export const mailboxQueryDefaults: MailboxQuery = {
  q: "",
  kind: "all",
  state: "all",
  sort: "name",
};

const pick = <T extends string>(value: string, options: readonly T[], fallback: T): T =>
  options.find((option) => option === value) ?? fallback;

export function normalizeMailboxQuery(query: MailboxQuery): MailboxQuery {
  return {
    q: query.q,
    kind: pick(query.kind, ["all", "shared", "personal", "quarantine"], "all"),
    state: pick(query.state, ["all", "on", "off"], "all"),
    sort: pick(query.sort, ["name", "address", "messages"], "name"),
  };
}

export const isMailboxQueryNarrowed = (query: MailboxQuery) =>
  query.q.trim() !== "" || query.kind !== "all" || query.state !== "all";

/** The mailboxes a toolbar state shows, in its order; search matches name, address and owner. */
export function filterMailboxes(
  data: Pick<MailboxAdminOverview, "mailboxes" | "people">,
  query: MailboxQuery,
): AdminMailbox[] {
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const owner = (box: AdminMailbox) =>
    data.people.find((person) => person.id === box.ownerId)?.displayName ?? "";
  return data.mailboxes
    .filter((box) => {
      if (query.kind !== "all" && box.kind !== query.kind) return false;
      if (query.state === "on" && !box.enabled) return false;
      if (query.state === "off" && box.enabled) return false;
      const text = [box.label, box.address, owner(box)].filter(Boolean).join(" ").toLowerCase();
      return words.every((word) => text.includes(word));
    })
    .sort((a, b) =>
      query.sort === "messages"
        ? b.messages - a.messages || a.label.localeCompare(b.label)
        : query.sort === "address"
          ? (a.address ?? "￿").localeCompare(b.address ?? "￿")
          : a.label.localeCompare(b.label),
    );
}
