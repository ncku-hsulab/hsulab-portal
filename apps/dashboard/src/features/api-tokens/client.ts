import { jsonBody, request } from "@/api/client";
import { choice, integer, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type ApiToken = components["schemas"]["ApiToken"];
export type ApiTokenList = components["schemas"]["ApiTokenList"];
export type ApiScope = ApiToken["scopes"][number];
export type CreatedApiToken = { token: string; item: ApiToken };

const SCOPES = [
  "profile:read",
  "apps:read",
  "apps:write",
  "guests:write",
  "notifications:read",
  "notifications:write",
  "announcements:read",
  "announcements:write",
  "status:read",
] as const satisfies readonly ApiScope[];

const maybe = (value: unknown) => (value === null || value === undefined ? null : text(value));

export function parseApiToken(value: unknown): ApiToken {
  const data = record(value);
  const owner = record(data.owner);
  return {
    id: text(data.id),
    name: text(data.name),
    prefix: text(data.prefix),
    scopes: items(data.scopes, (scope) => choice(scope, SCOPES)),
    owner: {
      id: text(owner.id),
      displayName: text(owner.displayName),
      username: text(owner.username),
    },
    expiresAt: text(data.expiresAt),
    lastUsedAt: maybe(data.lastUsedAt),
    lastUsedFrom: maybe(data.lastUsedFrom),
    rotatedAt: maybe(data.rotatedAt),
    previousValidUntil: maybe(data.previousValidUntil),
    revokedAt: maybe(data.revokedAt),
    createdAt: text(data.createdAt),
  };
}
function parseList(value: unknown): ApiTokenList {
  const data = record(value);
  return {
    items: items(data.items, parseApiToken),
    scopes: items(data.scopes, (entry) => {
      const scope = record(entry);
      return {
        scope: choice(scope.scope, SCOPES),
        label: text(scope.label),
        detail: text(scope.detail),
      };
    }),
    maxDays: integer(data.maxDays),
    defaultDays: integer(data.defaultDays),
    maxActive: integer(data.maxActive),
  };
}
function parseCreated(value: unknown): CreatedApiToken {
  const data = record(value);
  return { token: text(data.token), item: parseApiToken(data.item) };
}

/** The person's own API tokens, or everyone's for administrators (who may only revoke). */
export type ApiTokenScope = "me" | "admin";
const base = (scope: ApiTokenScope) => (scope === "me" ? "/me/api-tokens" : "/admin/api-tokens");

export async function getApiTokens(scope: ApiTokenScope, signal?: AbortSignal) {
  return parseList(await request(base(scope), { signal }));
}
export async function createApiToken(input: {
  name: string;
  scopes: ApiScope[];
  expiresInDays: number;
}) {
  return parseCreated(await request("/me/api-tokens", jsonBody("POST", input)));
}
export async function rotateApiToken(id: string, overlapHours: number) {
  return parseCreated(
    await request(
      `/me/api-tokens/${encodeURIComponent(id)}/rotate`,
      jsonBody("POST", { overlapHours }),
    ),
  );
}
export async function revokeApiToken(scope: ApiTokenScope, id: string) {
  await request(`${base(scope)}/${encodeURIComponent(id)}/revoke`, jsonBody("POST", {}));
}

export const apiTokenErrors: Record<string, string> = {
  too_many_tokens: "最多同時 20 個 API 權杖。先撤銷用不到的再建立。",
  automation_account: "自動化帳號以金鑰登入，不能建立 API 權杖。",
  rate_limited: "建立得太頻繁，請稍後再試。",
};

export const apiTokenEnded = (token: ApiToken, now = Date.now()) =>
  Boolean(token.revokedAt) || Date.parse(token.expiresAt) <= now;

/** Days left when a working token expires within 14 days, else null. */
export function apiTokenExpiresSoon(token: ApiToken, now = Date.now()): number | null {
  if (apiTokenEnded(token, now)) return null;
  const left = Date.parse(token.expiresAt) - now;
  return left <= 14 * 86_400_000 ? Math.ceil(left / 86_400_000) : null;
}
