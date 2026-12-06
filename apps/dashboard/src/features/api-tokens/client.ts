import { jsonBody, request } from "@/api/client";
import * as z from "zod/mini";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { ROTATION_OVERLAP_HOURS } from "@/features/access-tokens/rotation-model";

export type ApiToken = components["schemas"]["ApiToken"];
export type ApiTokenList = components["schemas"]["ApiTokenList"];
export type ApiScope = ApiToken["scopes"][number];
export type CreatedApiToken = { token: string; item: ApiToken };

export const parseApiToken = parseAs(schemas.ApiToken);
const parseList = parseAs(schemas.ApiTokenList);
const parseCreated = parseAs(z.object({ token: z.string(), item: schemas.ApiToken }));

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
/** 輪替: a new secret; the old one keeps working for 24 hours unless ended sooner. */
export async function rotateApiToken(id: string) {
  return parseCreated(
    await request(
      `/me/api-tokens/${encodeURIComponent(id)}/rotate`,
      jsonBody("POST", { overlapHours: ROTATION_OVERLAP_HOURS }),
    ),
  );
}
/** 立即撤銷舊密鑰. */
export async function revokePreviousApiToken(id: string) {
  return parseApiToken(
    await request(`/me/api-tokens/${encodeURIComponent(id)}/revoke-previous`, jsonBody("POST", {})),
  );
}
export async function revokeApiToken(scope: ApiTokenScope, id: string) {
  await request(`${base(scope)}/${encodeURIComponent(id)}/revoke`, jsonBody("POST", {}));
}

export const apiTokenErrors: Record<string, string> = {
  too_many_tokens: "最多同時 20 個 API 權杖。先撤銷用不到的再建立。",
  automation_account: "自動化帳號以金鑰登入，不能建立 API 權杖。",
};

export const apiTokenEnded = (token: ApiToken, now = Date.now()) =>
  Boolean(token.revokedAt) || Date.parse(token.expiresAt) <= now;

/** Days left when a working token expires within 14 days, else null. */
export function apiTokenExpiresSoon(token: ApiToken, now = Date.now()): number | null {
  if (apiTokenEnded(token, now)) return null;
  const left = Date.parse(token.expiresAt) - now;
  return left <= 14 * 86_400_000 ? Math.ceil(left / 86_400_000) : null;
}
