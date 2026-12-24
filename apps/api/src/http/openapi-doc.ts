import type { OpenAPIHono } from "@hono/zod-openapi";
import {
  CALLER_LABELS,
  describeLimit,
  LIMITS,
  POLICIES,
  SCOPE_LABELS,
  TAGS,
  TOKEN_SCOPES,
  type Caller,
  type Policy,
} from "../lib/api-policy.ts";

type Operation = {
  tags?: string[];
  description?: string;
  security?: Record<string, string[]>[];
  responses?: Record<string, unknown>;
  [key: string]: unknown;
};
type Document = {
  openapi: string;
  info: Record<string, unknown>;
  paths?: Record<string, Record<string, unknown>>;
  components?: { schemas?: Record<string, unknown>; [key: string]: unknown };
  tags?: unknown[];
  [key: string]: unknown;
};

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;

const INTRO = `HsuLab Portal 的 HTTP API。所有路徑都在 \`/api/v1\` 之下，回應是 JSON。

## 呼叫方式

| 方式 | 適合 | 怎麼帶 |
|---|---|---|
| 瀏覽器 | Portal 自己的頁面 | 登入後的 session cookie；寫入需同源 |
| CLI | \`hsulab\` 指令 | OAuth（授權碼＋PKCE 或裝置碼）取得的 \`Authorization: Bearer …\`；權限與網頁相同 |
| API 權杖 | 自己寫的腳本 | 在「帳號安全 › 權杖」或用 \`hsulab token create\` 建立的 \`hsp_…\`，以 \`Authorization: Bearer hsp_…\` 帶上；只能呼叫標有該 scope 的操作，永遠沒有管理員權限 |
| 服務權杖 | 自架服務查詢誰能使用它 | 自架服務的服務權杖 \`hsl_…\`（用途含「讀取使用者」，即 DIRECTORY），以 \`Authorization: Bearer hsl_…\` 帶上；只能讀取所屬服務的資料、能使用它的人，以及最近 90 天用過它的人 |

每個操作的說明最後一行寫著它接受哪些方式、需要哪個 scope 與它的限流。API 權杖呼叫未列出 scope 的操作會得到 \`403 api_token_not_allowed\`，缺 scope 得到 \`403 insufficient_scope\`。

## 限流

只有會寄信、推播或發站內通知的操作有限流（公告、邀請、登入與驗證碼、存取申請，以及會通知當事人的管理操作），其他操作不限次數。各操作的限額寫在它的說明裡，由所有副本共用計算。

被限流時回應 \`429\`，標頭 \`Retry-After\`（秒），內容至少有 \`{ "error": "rate_limited", "retryAfter": 秒 }\`。同一個呼叫者反覆被這些限額擋下，會留下稽核紀錄並通知管理員。

## API 權杖的 scope

${TOKEN_SCOPES.map((scope) => `- \`${scope}\`：${SCOPE_LABELS[scope].label}（${SCOPE_LABELS[scope].detail}）`).join("\n")}
`;

const SECURITY_SCHEMES = {
  portalSession: {
    type: "apiKey",
    in: "cookie",
    name: "__Host-hsulab_session",
    description: "Portal 的登入 cookie（瀏覽器）。",
  },
  cliOAuth: {
    type: "openIdConnect",
    openIdConnectUrl: "/.well-known/openid-configuration",
    description: "HsuLab CLI：OAuth 授權碼＋PKCE 或裝置碼，資源為 Portal API。",
  },
  apiToken: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "hsp_…",
    description: "個人 API 權杖，在「帳號安全 › 權杖」或用 `hsulab token create` 建立。",
  },
  routeServiceToken: {
    type: "http",
    scheme: "bearer",
    bearerFormat: "hsl_…",
    description:
      "自架服務的服務權杖（用途含「讀取使用者」，即 DIRECTORY）：讀取這個服務的資料、能使用它的人，以及最近 90 天用過它的人。",
  },
} as const;

const RATE_LIMITED = {
  description: "被限流：等 `Retry-After` 秒後再試。",
  headers: {
    "Retry-After": { description: "幾秒後可以再試。", schema: { type: "integer", minimum: 1 } },
  },
  content: {
    "application/json": {
      schema: {
        type: "object",
        properties: {
          error: { type: "string", example: "rate_limited" },
          retryAfter: { type: "integer", minimum: 1 },
        },
        required: ["error", "retryAfter"],
      },
    },
  },
};

function security(policy: Policy): Record<string, string[]>[] {
  const out: Record<string, string[]>[] = [];
  const has = (caller: Caller) => policy.callers.includes(caller);
  if (has("browser")) out.push({ portalSession: [] });
  if (has("cli")) out.push({ cliOAuth: [] });
  if (has("api_token") && policy.scope) out.push({ apiToken: [policy.scope] });
  if (has("route_token")) out.push({ routeServiceToken: [] });
  if (has("anyone")) out.push({});
  return out;
}

function summaryLine(policy: Policy): string {
  const callers = policy.callers
    .map((caller) =>
      caller === "api_token" && policy.scope
        ? `API 權杖（\`${policy.scope}\`）`
        : CALLER_LABELS[caller],
    )
    .join("、");
  const limits = (policy.limits ?? []).map((name) => describeLimit(LIMITS[name]));
  return `**呼叫方式**：${callers}　**限流**：${limits.length ? limits.join("；") : "不限"}`;
}

/**
 * The OpenAPI document, written from the policy table: tags in order, who may call each
 * operation (security), its scope and limits, and 429 answers. `publicOnly` leaves out
 * internal operations and the schemas only they use (the docs page); the full document feeds
 * the dashboard's generated types.
 */
export function portalDocument(app: OpenAPIHono, origin: string, publicOnly: boolean): Document {
  const document = app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: { title: "HsuLab Portal API", version: "1.0.0", description: INTRO },
  }) as unknown as Document;
  const paths = document.paths ?? {};
  for (const [path, item] of Object.entries(paths)) {
    for (const method of METHODS) {
      const operation = item[method] as Operation | undefined;
      if (!operation) continue;
      const policy = POLICIES[`${method.toUpperCase()} ${path}`];
      if (!policy || (publicOnly && policy.internal)) {
        if (publicOnly) delete item[method];
        else operation.tags = ["內部"];
        continue;
      }
      operation.tags = [policy.tag];
      operation.security = security(policy);
      operation["x-hsulab-callers"] = policy.callers;
      if (policy.scope) operation["x-hsulab-scope"] = policy.scope;
      if (policy.limits?.length)
        operation["x-hsulab-rate-limits"] = policy.limits.map((name) => ({
          name: LIMITS[name].name,
          limit: LIMITS[name].limit,
          windowSeconds: LIMITS[name].windowMs / 1000,
          per: LIMITS[name].key,
        }));
      const line = summaryLine(policy);
      operation.description = operation.description ? `${operation.description}\n\n${line}` : line;
      if (policy.limits?.length)
        operation.responses = { ...operation.responses, 429: RATE_LIMITED };
    }
    if (!METHODS.some((method) => item[method])) delete paths[path];
  }
  const usedTags = new Set(
    Object.values(paths).flatMap((item) =>
      METHODS.flatMap((method) => (item[method] as Operation | undefined)?.tags ?? []),
    ),
  );
  document.tags = TAGS.filter((tag) => usedTags.has(tag.name)).map((tag) => ({ ...tag }));
  document.servers = [{ url: origin }];
  document.components = {
    ...document.components,
    securitySchemes: SECURITY_SCHEMES,
  };
  if (publicOnly) pruneSchemas(document);
  return document;
}

/** Drops component schemas no remaining operation reaches (directly or through other schemas). */
function pruneSchemas(document: Document) {
  const schemas = document.components?.schemas;
  if (!schemas) return;
  const reached = new Set<string>();
  const queue: unknown[] = [document.paths];
  while (queue.length) {
    const node = queue.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      queue.push(...node);
      continue;
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "$ref" && typeof value === "string") {
        const name = value.replace("#/components/schemas/", "");
        if (!reached.has(name) && name in schemas) {
          reached.add(name);
          queue.push(schemas[name]);
        }
      } else queue.push(value);
    }
  }
  for (const name of Object.keys(schemas)) if (!reached.has(name)) delete schemas[name];
}
