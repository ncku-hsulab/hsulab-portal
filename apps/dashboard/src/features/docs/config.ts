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

/**
 * The tours 「帶我做一次」 may start: each one's title and first page (features/tours/catalog.ts
 * on the getting-started branch). `announce.post` waits for announcements, so no topic uses it yet.
 */
export const TOURS = {
  "app.add": { title: "新增一個應用", start: "/services/apps" },
  "app.add-connect": { title: "用 Connect 開放服務", start: "/services/apps/new" },
  "connect.add-machine": { title: "加入一台機器", start: "/connect" },
  "connect.share": { title: "分享機器給同學", start: "/connect" },
  "guest.invite": { title: "邀請外部人員", start: "/services/apps" },
  "announce.post": { title: "發公告", start: "/admin" },
} as const satisfies Record<string, { title: string; start: string }>;
