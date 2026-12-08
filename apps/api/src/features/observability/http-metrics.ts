import type { Context, MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import { LATENCY_BUCKETS, metrics } from "../../lib/metrics.ts";

/**
 * Request metrics for the Portal API, plus the sign-in steps read from the same responses.
 * Labels are route patterns (`/api/v1/apps/:id`), never the raw path, so ids and tokens never
 * become series.
 */

const requests = metrics.counter(
  "hsulab_portal_http_requests_total",
  "API requests by route pattern, method and status code.",
  ["route", "method", "code"],
);
const duration = metrics.histogram(
  "hsulab_portal_http_request_duration_seconds",
  "API response time by area (first path segment after /api/v1), streams excluded.",
  ["area"],
  LATENCY_BUCKETS,
);
const inFlight = metrics.gauge(
  "hsulab_portal_http_requests_in_flight",
  "API requests being answered right now (streams count until their response starts).",
);
const streams = metrics.counter(
  "hsulab_portal_http_streams_total",
  "Long-lived responses (Server-Sent Events) started, by route pattern.",
  ["route"],
);
const authSteps = metrics.counter(
  "hsulab_portal_auth_steps_total",
  "Sign-in steps by step and result (success, failure, limited, error).",
  ["step", "result"],
);

/**
 * Sign-in endpoints and the step each one is. `passkey`, `email_code`, `oauth`, `mfa`,
 * `device_approve` and the guest steps finish a factor; the others start or end one.
 */
const AUTH_STEPS: Record<string, string> = {
  "POST /api/v1/auth/passkey/options": "passkey_options",
  "POST /api/v1/auth/passkey/verify": "passkey",
  "POST /api/v1/auth/email/start": "email_code_sent",
  "POST /api/v1/auth/email/verify": "email_code",
  "POST /api/v1/auth/mfa/verify": "mfa",
  "GET /api/v1/auth/oauth/:provider/start": "oauth_start",
  "GET /api/v1/auth/oauth/:provider/callback": "oauth",
  "POST /api/v1/auth/sign-in/start": "device_request",
  "POST /api/v1/auth/sign-in/requests/:id/email": "device_email_fallback",
  "POST /api/v1/me/sign-in-requests/:id/approve": "device_approve",
  "POST /api/v1/me/sign-in-requests/:id/deny": "device_deny",
  "POST /api/v1/auth/logout": "sign_out",
  "POST /api/v1/gateway/sign-in/external/start": "guest_code_sent",
  "POST /api/v1/gateway/sign-in/external/verify": "guest_code",
  "POST /api/v1/gateway/sign-in/external/link": "guest_link",
  "POST /api/v1/gateway/sign-in/external/request": "guest_request",
  "POST /api/v1/gateway-agent/redeem": "app_session",
};

/** success, failure (refused: wrong code, expired, unknown), limited (429) or error (5xx). */
export function stepResult(status: number, location: string | null): string {
  if (status >= 500) return "error";
  if (status === 429) return "limited";
  if (status >= 400) return "failure";
  // OAuth answers both ways with a redirect; a failure carries `oauth_error`.
  if (location?.includes("oauth_error=")) return "failure";
  return "success";
}

/** `/api/v1/admin/apps/:id` → `admin`; anything outside `/api/v1/` → `other`. */
export function areaOf(route: string): string {
  const match = /^\/api\/v1\/([a-z0-9-]+)/.exec(route);
  return match?.[1] ?? "other";
}

const routeOf = (c: Context) => {
  const route = routePath(c);
  // Only middleware matched: no handler, so no pattern worth a series.
  return !route || route.endsWith("*") ? "unmatched" : route;
};

export function httpMetrics(): MiddlewareHandler {
  return async (c, next) => {
    const started = performance.now();
    inFlight.inc();
    let status = 500;
    try {
      await next();
      status = c.res.status;
    } finally {
      inFlight.dec();
      const route = routeOf(c);
      const method = c.req.method;
      requests.inc({ route, method, code: String(status) });
      const stream = (c.res.headers.get("content-type") ?? "").startsWith("text/event-stream");
      if (stream) streams.inc({ route });
      else duration.observe((performance.now() - started) / 1000, { area: areaOf(route) });
      const step = AUTH_STEPS[`${method} ${route}`];
      if (step) authSteps.inc({ step, result: stepResult(status, c.res.headers.get("location")) });
    }
  };
}
