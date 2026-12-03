import { jsonBody, request } from "@/api/client";
import { choice, flag, integer, items, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { parseToken, type AccessToken } from "@/features/access-tokens/client";

/** 存取 pages of a route: 存取預覽, 登出所有人 and its service tokens. */

export type AccessPreview = components["schemas"]["AccessPreview"];
export type AccessPreviewInput = components["schemas"]["AccessPreviewInput"];
export type { AccessToken };
export type NewRouteServiceToken = components["schemas"]["NewRouteServiceToken"];

const base = (id: string) => `/admin/app-routes/${encodeURIComponent(id)}`;
const nullableText = (value: unknown) => (value == null ? null : text(value));

export async function previewRouteAccess(
  id: string,
  input: AccessPreviewInput,
): Promise<AccessPreview> {
  const data = record(
    await request(`${base(id)}/access-preview`, {
      ...jsonBody("POST", input),
      invalidate: false,
    }),
  );
  const rule = data.rule == null ? null : record(data.rule);
  const subject = record(data.subject);
  return {
    outcome: choice(data.outcome, [
      "allowed",
      "allowed_anonymous",
      "sign_in_required",
      "token_required",
      "denied",
    ] as const),
    identity: flag(data.identity),
    requirement: text(data.requirement),
    audience: text(data.audience),
    rule: rule && {
      id: text(rule.id),
      prefix: text(rule.prefix),
      methods: items(rule.methods, text),
    },
    reasons: items(data.reasons, text),
    subject: {
      kind: choice(subject.kind, ["anonymous", "member", "guest"] as const),
      name: nullableText(subject.name),
    },
  };
}

export async function revokeRouteSessions(
  id: string,
): Promise<{ members: number; guests: number }> {
  const data = record(await request(`${base(id)}/sessions/revoke`, jsonBody("POST", {})));
  return { members: integer(data.members), guests: integer(data.guests) };
}

export async function loadServiceTokens(id: string, signal: AbortSignal): Promise<AccessToken[]> {
  const data = record(await request(`${base(id)}/service-tokens`, { signal }));
  return items(data.items, parseToken);
}

export async function createServiceToken(
  id: string,
  input: NewRouteServiceToken,
): Promise<{ token: string; item: AccessToken }> {
  const data = record(await request(`${base(id)}/service-tokens`, jsonBody("POST", input)));
  return { token: text(data.token), item: parseToken(data.item) };
}

export async function rotateServiceToken(
  id: string,
  tokenId: string,
  overlapHours: number,
): Promise<{ token: string; item: AccessToken }> {
  const data = record(
    await request(
      `${base(id)}/service-tokens/${encodeURIComponent(tokenId)}/rotate`,
      jsonBody("POST", { overlapHours }),
    ),
  );
  return { token: text(data.token), item: parseToken(data.item) };
}

export async function revokeServiceToken(id: string, tokenId: string): Promise<void> {
  await request(
    `${base(id)}/service-tokens/${encodeURIComponent(tokenId)}/revoke`,
    jsonBody("POST", {}),
  );
}
