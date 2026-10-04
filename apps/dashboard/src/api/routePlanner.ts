import { UserFacingError } from "@/lib/errors";
import { request } from "./client";
import type { components, paths } from "./schema.gen";

export type RouteDraft = components["schemas"]["ProxyRouteDraft"];
export type PlannerOptions = components["schemas"]["ProxyRoutePlannerOptions"];
export type RoutePreview = components["schemas"]["ProxyRouteDraftPreview"];
export type RouteDraftInput = NonNullable<
  paths["/api/v1/admin/route-drafts"]["post"]["requestBody"]
>["content"]["application/json"];
export type PreviewInput = NonNullable<
  paths["/api/v1/admin/route-drafts/preview"]["post"]["requestBody"]
>["content"]["application/json"];
export type UpdateInput = NonNullable<
  paths["/api/v1/admin/route-drafts/{id}"]["patch"]["requestBody"]
>["content"]["application/json"];

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new UserFacingError("路由草稿 API 回應格式不符。");
  return value as Record<string, unknown>;
}
function string(value: unknown): string {
  if (typeof value !== "string") throw new UserFacingError("路由草稿 API 回應格式不符。");
  return value;
}
function number(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1)
    throw new UserFacingError("路由草稿 API 回應格式不符。");
  return value;
}
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new UserFacingError("路由草稿 API 回應格式不符。");
  return value;
}
function previewField(value: unknown): RoutePreview["changes"][number]["field"] {
  if (value !== "name" && value !== "hostname" && value !== "upstream")
    throw new UserFacingError("預覽欄位格式不符。");
  return value;
}
function draft(value: unknown): RouteDraft {
  const data = record(value);
  if (data.state !== "DRAFT_NOT_PUBLISHED") throw new UserFacingError("路由草稿狀態不符。");
  return {
    id: string(data.id),
    name: string(data.name),
    hostnameLabel: string(data.hostnameLabel),
    suffix: string(data.suffix),
    upstreamKey: string(data.upstreamKey),
    upstreamOrigin: string(data.upstreamOrigin),
    hostname: string(data.hostname),
    revision: number(data.revision),
    state: data.state,
    createdAt: string(data.createdAt),
    updatedAt: string(data.updatedAt),
  };
}
function mutation(method: "POST" | "PATCH", path: string, body: object): Promise<unknown> {
  return request(path, {
    method,
    headers: { "Content-Type": "application/json", "X-Requested-With": "XMLHttpRequest" },
    body: JSON.stringify(body),
  });
}

export async function getPlannerOptions(signal?: AbortSignal): Promise<PlannerOptions> {
  const data = record(await request("/admin/route-drafts/options", { signal }));
  if (typeof data.configured !== "boolean") throw new UserFacingError("路由規劃設定格式不符。");
  return {
    configured: data.configured,
    suffixes: array(data.suffixes).map(string),
    upstreams: array(data.upstreams).map((item) => {
      const entry = record(item);
      return { key: string(entry.key), origin: string(entry.origin) };
    }),
  };
}
export async function getRouteDrafts(signal?: AbortSignal): Promise<RouteDraft[]> {
  return array(await request("/admin/route-drafts", { signal })).map(draft);
}
export async function previewRouteDraft(input: PreviewInput): Promise<RoutePreview> {
  const data = record(await mutation("POST", "/admin/route-drafts/preview", input));
  if (data.baseline !== "EMPTY_DRAFT" && data.baseline !== "SAVED_DRAFT")
    throw new UserFacingError("預覽基準格式不符。");
  if (data.publishedState !== "NOT_QUERIED" || data.wouldPublish !== false)
    throw new UserFacingError("預覽發布狀態不符。");
  const notChecked = array(data.notChecked).map(string);
  if (notChecked.some((item) => !["DNS", "TLS", "TRAEFIK", "UPSTREAM_REACHABILITY"].includes(item)))
    throw new UserFacingError("預覽檢查狀態不符。");
  const changes = array(data.changes).map((item) => {
    const change = record(item);
    const field = previewField(change.field);
    return {
      field,
      from: change.from === null ? null : string(change.from),
      to: string(change.to),
    };
  });
  return {
    baseline: data.baseline,
    baselineRevision: data.baselineRevision === null ? null : number(data.baselineRevision),
    changes,
    targetHostname: string(data.targetHostname),
    targetUpstreamOrigin: string(data.targetUpstreamOrigin),
    publishedState: "NOT_QUERIED",
    wouldPublish: false,
    notChecked: notChecked as RoutePreview["notChecked"],
  };
}
export async function createRouteDraft(input: RouteDraftInput): Promise<RouteDraft> {
  return draft(await mutation("POST", "/admin/route-drafts", input));
}
export async function updateRouteDraft(id: string, input: UpdateInput): Promise<RouteDraft> {
  return draft(await mutation("PATCH", `/admin/route-drafts/${encodeURIComponent(id)}`, input));
}

export async function loadPlanner(signal: AbortSignal) {
  const [options, drafts] = await Promise.all([getPlannerOptions(signal), getRouteDrafts(signal)]);
  return { options, drafts };
}
