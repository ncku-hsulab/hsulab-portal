import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

/** What deleting an account takes with it, as GET /admin/users/{id}/deletion answers. */
export type UserDeletion = components["schemas"]["UserDeletion"];
export type UserDeleted = components["schemas"]["UserDeleted"];

export const parseUserDeletion = parseAs(schemas.UserDeletion);

/** The impact of deleting an account; nothing changes. */
export async function getUserDeletion(id: string): Promise<UserDeletion> {
  return parseUserDeletion(await request(`/admin/users/${encodeURIComponent(id)}/deletion`));
}

/** Deletes the account with everything the preview listed (needs a recent identity check). */
export async function deleteUser(id: string): Promise<UserDeleted> {
  return parseAs(schemas.UserDeleted)(
    await request(`/admin/users/${encodeURIComponent(id)}/delete`, jsonBody("POST", {})),
  );
}

const providerName: Record<string, string> = { GITHUB: "GitHub", GOOGLE: "Google" };
/** Up to three names, then 「等 N 個」, so a long list stays one line. */
const few = (names: string[]) =>
  names.length <= 3 ? names.join("、") : `${names.slice(0, 3).join("、")} 等 ${names.length} 個`;

/**
 * The preview in the deletion review's words: one short line each. Deleting an account always
 * takes the hold step.
 */
export function userDeletionLines(preview: UserDeletion) {
  const { user } = preview;
  const removed = [`帳號 @${user.username}，之後不能再登入`];
  const changed: string[] = [];
  const kept = ["稽核紀錄"];
  if (preview.sessions) removed.push(`${preview.sessions} 個登入立即結束`);
  if (preview.passkeys) removed.push(`${preview.passkeys} 個 Passkey`);
  if (preview.automationKeys) removed.push(`${preview.automationKeys} 把自動化金鑰`);
  if (preview.apiTokens) removed.push(`${preview.apiTokens} 個 API 權杖`);
  if (preview.accessTokens) removed.push(`${preview.accessTokens} 個存取權杖`);
  if (preview.roles.length) removed.push(`角色：${few(preview.roles)}`);
  if (preview.signInLinks.length)
    removed.push(
      `連結的登入方式：${preview.signInLinks.map((name) => providerName[name] ?? name).join("、")}`,
    );
  if (preview.signInLinks.includes("GITHUB")) removed.push("由 Portal 邀請的 GitHub 組織成員資格");
  if (preview.nas) removed.push(`NAS 帳號 ${preview.nas.username} 與家目錄`);
  if (preview.sharedMailboxes) removed.push(`${preview.sharedMailboxes} 個共用信箱的存取`);
  removed.push(
    preview.pushDevices ? `通知、設定與 ${preview.pushDevices} 台裝置的推播` : "通知與設定",
  );
  if (user.kind === "PERSON") removed.push("HsuLab Connect 存取");

  const routes = preview.apps.filter((app) => app.memberZone && app.hostname);
  const others = preview.apps.filter((app) => !(app.memberZone && app.hostname));
  for (const route of routes) changed.push(`${route.hostname}：網址不變，改由管理員負責`);
  if (others.length) changed.push(`${few(others.map((app) => `「${app.name}」`))}改由管理員負責`);
  for (const box of preview.mailboxes) changed.push(`信箱 ${box.address} 交給管理員`);
  if (preview.machines) changed.push(`${preview.machines} 台 Connect 機器改由管理員附加路由`);
  if (preview.announcements) kept.push(`${preview.announcements} 則公告，不再顯示作者`);
  return { removed, changed, kept, hold: true as const };
}
