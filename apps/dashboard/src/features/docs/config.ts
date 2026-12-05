/**
 * What differs between the Portal and the website: where the docs live and who they are written
 * for. Everything else in `features/docs` outside `content/` is the same in both repositories.
 */
export const DOCS_BASE = "/docs";
export const DOCS_TITLE = "說明";

/** Who a topic is written for; a label and a search filter, never an access rule. */
export const AUDIENCES = ["member", "owner", "admin"] as const;
export const audienceLabels: Record<(typeof AUDIENCES)[number], string> = {
  member: "成員",
  owner: "應用負責人",
  admin: "管理員",
};

/** The app's tour ids (the onboarding topics) that 「帶我做一次」 may start. */
export const TOUR_IDS = [
  "apps",
  "services",
  "routes",
  "mailbox",
  "security",
  "nas",
  "admin",
] as const;
