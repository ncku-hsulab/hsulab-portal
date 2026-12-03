import { jsonBody, request } from "@/api/client";
import { choice, integer, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";

export type AccessToken = components["schemas"]["AccessToken"];
export type AccessTokenList = components["schemas"]["AccessTokenList"];
export type TokenRoute = components["schemas"]["AccessTokenRoute"];
export type NewToken = components["schemas"]["NewAccessToken"];
export type NewServiceToken = components["schemas"]["NewServiceToken"];
export type CreatedToken = { token: string; item: AccessToken };

const maybe = (value: unknown) => (value === null || value === undefined ? null : text(value));
const parseRoute = (value: unknown): TokenRoute => {
  const data = record(value);
  return { id: text(data.id), name: text(data.name), hostname: text(data.hostname) };
};
export function parseToken(value: unknown): AccessToken {
  const data = record(value);
  const owner = data.owner === null ? null : record(data.owner);
  return {
    id: text(data.id),
    name: text(data.name),
    prefix: text(data.prefix),
    kind: choice(data.kind, ["PERSONAL", "SERVICE"] as const),
    owner: owner && {
      id: text(owner.id),
      displayName: text(owner.displayName),
      username: text(owner.username),
    },
    routes: items(data.routes, parseRoute),
    scopes: items(data.scopes ?? ["GATEWAY"], (scope) =>
      choice(scope, ["GATEWAY", "DIRECTORY"] as const),
    ),
    rateLimit: data.rateLimit == null ? null : integer(data.rateLimit),
    directoryRateLimit: data.directoryRateLimit == null ? null : integer(data.directoryRateLimit),
    expiresAt: maybe(data.expiresAt),
    revokedAt: maybe(data.revokedAt),
    lastUsedAt: maybe(data.lastUsedAt),
    useCount: integer(data.useCount),
    rotatedAt: maybe(data.rotatedAt),
    previousValidUntil: maybe(data.previousValidUntil),
    createdAt: text(data.createdAt),
  };
}
function parseList(value: unknown): AccessTokenList {
  const data = record(value);
  return { routes: items(data.routes, parseRoute), items: items(data.items, parseToken) };
}
function parseCreated(value: unknown): CreatedToken {
  const data = record(value);
  return { token: text(data.token), item: parseToken(data.item) };
}

/** Where a page's requests go: the person's own tokens, or all of them for admins. */
export type TokenScope = "me" | "admin";
const base = (scope: TokenScope) => (scope === "me" ? "/me/access-tokens" : "/admin/access-tokens");

export async function getTokens(scope: TokenScope, signal?: AbortSignal) {
  return parseList(await request(base(scope), { signal }));
}
export async function createToken(scope: TokenScope, input: NewToken | NewServiceToken) {
  return parseCreated(await request(base(scope), jsonBody("POST", input)));
}
export async function revokeToken(scope: TokenScope, id: string) {
  await request(`${base(scope)}/${encodeURIComponent(id)}/revoke`, jsonBody("POST", {}));
}
export async function setTokenLimit(id: string, rateLimit: number | null) {
  return parseToken(
    await request(
      `/admin/access-tokens/${encodeURIComponent(id)}`,
      jsonBody("PATCH", { rateLimit }),
    ),
  );
}

export const tokenErrors: Record<string, string> = {
  invalid_token_request: "選了無法使用權杖的路由，或到期日已經過去。請重新整理後再試。",
};

const DAY = 86_400_000;
/** Never used for 90 days (or never used since created 90 days ago). */
export const idle = (token: AccessToken, now = Date.now()) =>
  !token.revokedAt && now - Date.parse(token.lastUsedAt ?? token.createdAt) > 90 * DAY;
export const expired = (token: AccessToken, now = Date.now()) =>
  token.expiresAt !== null && Date.parse(token.expiresAt) <= now;
