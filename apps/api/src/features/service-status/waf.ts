import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { request } from "node:https";
import { createRoute, z } from "@hono/zod-openapi";
import { highRiskRefusal, json, type RouteContext } from "../../http/context.ts";
import { errorSchema } from "../../http/contracts.ts";
import { hasAdminRole } from "../../lib/security.ts";
import type { Prometheus } from "./prometheus.ts";

const mode = z.enum(["protect", "monitor", "custom"]);
const revision = z.string().regex(/^\d{1,32}$/);
const selector = z.object({
  metadata: z.object({ resourceVersion: revision }),
  spec: z.object({
    chain: z.object({
      middlewares: z.tuple([
        z.object({ name: z.enum(["waf-protect", "waf-monitor", "waf-custom"]) }),
      ]),
    }),
  }),
});
const state = z.object({ mode, revision }).openapi("WafMode");
const change = state.strict();
const status = state
  .extend({
    engine: z.boolean().nullable(),
    checked: z.number().nullable(),
    blocked: z.number().nullable(),
    tests: z.number().nullable(),
    observed: mode.nullable(),
  })
  .openapi("WafStatus");
type Change = z.infer<typeof change>;
const directory = "/var/run/hsulab-waf";
const path = "/apis/traefik.io/v1alpha1/namespaces/hsulab-production/middlewares/waf-observe";

async function kube(path: string, body?: string) {
  const [ca, token] = await Promise.all([
    readFile(directory + "/ca.crt"),
    readFile(directory + "/token", "utf8"),
  ]);
  const obj = await new Promise<unknown>((resolve, reject) => {
    const req = request(
      {
        hostname: "kubernetes.default.svc",
        path,
        ca,
        method: body ? "PATCH" : "GET",
        signal: AbortSignal.timeout(4000),
        headers: {
          Authorization: "Bearer " + token.trim(),
          ...(body ? { "Content-Type": "application/json-patch+json" } : {}),
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          reject(new Error("selector rejected"));
          return;
        }
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (part: string) => {
          text += part;
          if (text.length > 65536) res.destroy(new Error("response too large"));
        });
        res.on("error", reject);
        res.on("end", () => {
          try {
            resolve(JSON.parse(text));
          } catch {
            reject(new Error("invalid selector"));
          }
        });
      },
    );
    req.on("error", reject);
    req.end(body);
  });
  return obj;
}
export async function readSelector(update?: Change) {
  const body = update
    ? JSON.stringify([
        { op: "test", path: "/metadata/resourceVersion", value: update.revision },
        { op: "replace", path: "/spec/chain/middlewares/0/name", value: "waf-" + update.mode },
      ])
    : undefined;
  const value = selector.parse(await kube(path, body));
  return {
    mode: mode.parse(value.spec.chain.middlewares[0].name.slice(4)),
    revision: value.metadata.resourceVersion,
  };
}

const filters = z.object({
  group: z.enum(["site", "country", "rule"]).optional(),
  country: z
    .string()
    .regex(/^(?:[A-Z]{2}|private|unknown)$/)
    .optional(),
  event: z.string().uuid().optional(),
  before: z
    .string()
    .regex(/^[1-9]\d{0,15}$/)
    .optional(),
  action: z.enum(["block", "observe"]).optional(),
  site: z
    .string()
    .regex(/^[a-z0-9.-]{1,253}$/)
    .optional(),
  rule: z
    .string()
    .regex(/^[a-zA-Z0-9_./-]{1,96}$/)
    .optional(),
  ref: z
    .string()
    .regex(/^WAF-[A-Z0-9]{5,9}-[A-F0-9]{12}$/i)
    .optional(),
});
const recent = z
  .object({
    groups: z
      .array(
        z.object({
          key: z.string().max(253),
          total: z.number().int().nonnegative(),
          blocked: z.number().int().nonnegative(),
        }),
      )
      .max(2048)
      .optional(),
    items: z
      .array(
        z.object({
          country: z.string().regex(/^(?:[A-Z]{2}|private|unknown)$/),
          cursor: z.number().int().positive(),
          id: z.string().uuid(),
          time: z.number().int(),
          site: z.string().max(253),
          ip: z.string().max(45),
          path: z.string().max(512),
          method: z.string().max(12),
          blocked: z.boolean(),
          protocol: z.string().max(12),
          headers: z.object({
            "user-agent": z.string().max(180).optional(),
            "content-type": z.string().max(180).optional(),
            accept: z.string().max(180).optional(),
          }),
          rules: z
            .array(
              z.object({ name: z.string().max(96), zones: z.array(z.string().max(40)).max(8) }),
            )
            .max(32),
        }),
      )
      .max(50),
  })
  .openapi("WafEvents");
async function eventData(input: z.infer<typeof filters>, endpoint = "events") {
  const key = await readFile(directory + "/event-key", "utf8");
  const url = new URL("http://waf-events.hsulab-waf.svc:8765/" + endpoint);
  for (const [k, v] of Object.entries(input)) if (v) url.searchParams.set(k, v);
  const response = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(3000),
    headers: { Authorization: "Bearer " + key.trim() },
  });
  if (!response.ok || Number(response.headers.get("content-length") ?? Infinity) > 1500000)
    throw new Error("event read failed");
  return response.json() as Promise<unknown>;
}
async function readEvents(input: z.infer<typeof filters>) {
  return recent.parse(await eventData(input));
}
const policyPath = "/api/v1/admin/status/waf/policy";
const configPath = "/api/v1/namespaces/hsulab-waf/configmaps/waf-policy";
const group = z.enum(["patch", "files", "sql", "xss", "code", "scanner", "protocol"]);
const block = z.array(group).max(7);
const action = z.enum(["observe", "skip"]);
const ruleName = z
  .string()
  .regex(
    /^(?:crowdsecurity\/vpatch-[a-zA-Z0-9_.-]+|(?:913|920|921|930|931|932|933|934|941|942)\d{3})$/,
  )
  .max(96);
const exception = z
  .object({
    site: z
      .string()
      .regex(/^[a-z0-9.-]{1,253}$/)
      .refine((s) => s !== "other"),
    path: z.string().regex(/^\/[a-zA-Z0-9_./~-]{0,255}$/),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"]),
    rule: ruleName,
    action,
    until: z.number().int().nonnegative(),
  })
  .strict();
const config = z
  .object({
    id: z.string().regex(/^[a-z0-9-]{1,40}$/),
    block,
    exceptions: z.array(exception).max(64),
  })
  .strict();
const policy = config.extend({ revision, ready: z.boolean() }).openapi("WafPolicy");
const edit = z
  .discriminatedUnion("op", [
    z.object({ revision, op: z.literal("groups"), block }).strict(),
    z
      .object({ revision, op: z.literal("revoke"), index: z.number().int().min(0).max(63) })
      .strict(),
    z
      .object({
        revision,
        op: z.literal("add"),
        event: z.string().uuid(),
        rule: ruleName,
        action,
        permanent: z.boolean(),
      })
      .strict(),
  ])
  .openapi("WafEdit");
async function readSettings(update?: { revision: string; value: z.infer<typeof config> }) {
  const body = update
    ? JSON.stringify([
        { op: "test", path: "/metadata/resourceVersion", value: update.revision },
        { op: "replace", path: "/data/policy.json", value: JSON.stringify(update.value) },
      ])
    : undefined;
  const cm = z
    .object({
      metadata: z.object({ resourceVersion: revision }),
      data: z.object({ "policy.json": z.string().max(65536) }),
    })
    .parse(await kube(configPath, body));
  const value = config.parse(JSON.parse(cm.data["policy.json"]));
  const applied = await eventData({}, "policy")
    .then((x) => z.object({ id: z.string() }).parse(x).id)
    .catch(() => null);
  return { ...value, revision: cm.metadata.resourceVersion, ready: applied === value.id };
}
export function registerWaf(
  { app, db, authenticateRequest }: RouteContext,
  prom: Prometheus | null,
  select = readSelector,
  list = readEvents,
  settings = readSettings,
) {
  const errors = { 403: json(errorSchema), 503: json(errorSchema) };
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status/waf/events",
      request: { query: filters },
      responses: { 200: json(recent), ...errors },
    }),
    async (c) => {
      c.header("Cache-Control", "private, no-store");
      const user = await authenticateRequest(c);
      if (!user || user.via !== "cookie" || !hasAdminRole(user))
        return c.json({ error: "forbidden" }, 403);
      try {
        return c.json(await list(c.req.valid("query")), 200);
      } catch {
        return c.json({ error: "events_unavailable" }, 503);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/api/v1/admin/status/waf",
      responses: { 200: json(status), ...errors },
    }),
    async (c) => {
      const user = await authenticateRequest(c);
      if (!user || !hasAdminRole(user)) return c.json({ error: "forbidden" }, 403);
      try {
        const current = await select();
        const query = async (expr: string) =>
          (await prom?.query(expr, Math.floor(Date.now() / 1000)).catch(() => []))?.[0]?.value ??
          null;
        const [up, checked, blocked, tests, protect, monitor, custom] = await Promise.all([
          query('min(up{job="monitoring/appsec"})'),
          query('sum(increase(cs_appsec_reqs_total{appsec_engine!="custom-crs"}[1h]))'),
          query("sum(increase(cs_appsec_block_total[1h])) or vector(0)"),
          query('sum(increase(cs_appsec_rule_hits{rule_name="hsulab/check"}[1h])) or vector(0)'),
          query('sum(increase(cs_appsec_reqs_total{appsec_engine="ingress"}[1m]))'),
          query('sum(increase(cs_appsec_reqs_total{appsec_engine="monitor"}[1m]))'),
          query('sum(increase(cs_appsec_reqs_total{appsec_engine="custom"}[1m]))'),
        ]);
        const observed =
          up !== 1 || [protect, monitor, custom].filter(Boolean).length !== 1
            ? null
            : mode.parse(custom ? "custom" : protect ? "protect" : "monitor");
        return c.json(
          {
            ...current,
            engine: up === null ? null : up === 1,
            checked,
            blocked: blocked === null || tests === null ? null : Math.max(0, blocked - tests),
            tests,
            observed,
          },
          200,
        );
      } catch {
        return c.json({ error: "waf_unavailable" }, 503);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/api/v1/admin/status/waf",
      request: { body: { required: true, content: { "application/json": { schema: change } } } },
      responses: { 200: json(state), 409: json(errorSchema), ...errors },
    }),
    async (c) => {
      const user = await authenticateRequest(c);
      if (!user || !hasAdminRole(user)) return c.json({ error: "forbidden" }, 403);
      const denied = highRiskRefusal(user, "admin");
      if (denied) return c.json({ error: denied }, 403);
      const input = c.req.valid("json");
      try {
        const before = await select();
        if (input.revision !== before.revision) return c.json({ error: "waf_changed" }, 409);
        if (input.mode === "custom" && !(await settings()).ready)
          return c.json({ error: "waf_pending" }, 409);
        if (input.mode === before.mode) return c.json(before, 200);
        const audit = await db.auditEvent.create({
          data: {
            actorId: user.user.id,
            action: "waf.mode",
            targetType: "Middleware",
            targetId: "waf-observe",
            outcome: "requested",
            detail: { previous: before.mode, next: input.mode, revision: before.revision },
          },
        });
        const applied = await select(input);
        if (applied.mode !== input.mode) throw new Error("mode not applied");
        await db.auditEvent.update({ where: { id: audit.id }, data: { outcome: "success" } });
        return c.json(applied, 200);
      } catch {
        return c.json({ error: "waf_unavailable" }, 503);
      }
    },
  );
  app.openapi(
    createRoute({ method: "get", path: policyPath, responses: { 200: json(policy), ...errors } }),
    async (c) => {
      c.header("Cache-Control", "private, no-store");
      const user = await authenticateRequest(c);
      if (!user || user.via !== "cookie" || !hasAdminRole(user))
        return c.json({ error: "forbidden" }, 403);
      try {
        return c.json(await settings(), 200);
      } catch {
        return c.json({ error: "waf_unavailable" }, 503);
      }
    },
  );
  app.openapi(
    createRoute({
      method: "post",
      path: policyPath,
      request: { body: { required: true, content: { "application/json": { schema: edit } } } },
      responses: { 200: json(policy), 409: json(errorSchema), ...errors },
    }),
    async (c) => {
      c.header("Cache-Control", "private, no-store");
      const user = await authenticateRequest(c);
      if (!user || user.via !== "cookie" || !hasAdminRole(user))
        return c.json({ error: "forbidden" }, 403);
      const denied = highRiskRefusal(user, "admin");
      if (denied) return c.json({ error: denied }, 403);
      const input = c.req.valid("json");
      try {
        const before = await settings();
        if (input.revision !== before.revision) return c.json({ error: "waf_changed" }, 409);
        const now = Math.floor(Date.now() / 1000);
        let exceptions = before.exceptions.filter(
          (x, i) => (!x.until || x.until > now) && (input.op !== "revoke" || input.index !== i),
        );
        if (input.op === "revoke" && !before.exceptions[input.index])
          return c.json({ error: "waf_changed" }, 409);
        if (input.op === "add") {
          const hit = (await list({ event: input.event })).items.find(
            (h) => h.id === input.event && h.rules.some((r) => r.name === input.rule),
          );
          const entry = exception.safeParse({
            site: hit?.site,
            path: hit?.path,
            method: hit?.method,
            rule: input.rule,
            action: input.action,
            until: input.permanent ? 0 : now + 86400,
          });
          if (!entry.success) return c.json({ error: "waf_exception_invalid" }, 409);
          const { site, method, path, rule } = entry.data;
          exceptions = exceptions.filter(
            (x) => x.site !== site || x.method !== method || x.path !== path || x.rule !== rule,
          );
          if (exceptions.length >= 64) return c.json({ error: "waf_exception_limit" }, 409);
          exceptions.push(entry.data);
        }
        const value = config.parse({
          id: randomUUID(),
          block: input.op === "groups" ? [...new Set(input.block)] : before.block,
          exceptions,
        });
        const audit = await db.auditEvent.create({
          data: {
            actorId: user.user.id,
            action: "waf.policy",
            targetType: "ConfigMap",
            targetId: "waf-policy",
            outcome: "requested",
            detail: { ...input, previous: before.id, next: value.id },
          },
        });
        const applied = await settings({ revision: before.revision, value });
        if (applied.id !== value.id) throw new Error("policy not saved");
        await db.auditEvent.update({ where: { id: audit.id }, data: { outcome: "success" } });
        return c.json(applied, 200);
      } catch {
        return c.json({ error: "waf_unavailable" }, 503);
      }
    },
  );
}
