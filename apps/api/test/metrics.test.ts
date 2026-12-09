import assert from "node:assert/strict";
import test from "node:test";
import { createApp } from "../src/app.ts";
import { areaOf, stepResult, streamKind } from "../src/features/observability/http-metrics.ts";
import { observeMailer } from "../src/features/observability/runtime-metrics.ts";
import { readConfig } from "../src/lib/config.ts";
import { createDb } from "../src/lib/db.ts";
import { MailFailure } from "../src/lib/mail.ts";
import { Registry, metrics } from "../src/lib/metrics.ts";

const token = "metrics-test-token-0123456789abcdef0123";
const config = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/portal_test",
  PUBLIC_ORIGIN: "http://127.0.0.1:3000",
  OTP_SECRET: "01234567890123456789012345678901",
  PROBE_SD_TOKEN: token,
});
const app = createApp({
  db: createDb(config.DATABASE_URL),
  config,
  mailer: {
    async sendCode() {},
    async sendNotice() {},
  },
});

test("registry renders counters, gauges and histograms in Prometheus text", () => {
  const registry = new Registry();
  registry.counter("t_total", "help", ["a"]).inc({ a: 'x"y' }, 2);
  registry.gauge("t_gauge", "help").set(1.5);
  const histogram = registry.histogram("t_seconds", "help", ["k"], [0.1, 1]);
  histogram.observe(0.05, { k: "v" });
  histogram.observe(5, { k: "v" });
  const text = registry.render();
  assert.match(text, /# TYPE t_total counter\nt_total\{a="x\\"y"\} 2\n/);
  assert.match(text, /t_gauge 1\.5\n/);
  assert.match(text, /t_seconds_bucket\{k="v",le="0\.1"\} 1\n/);
  assert.match(text, /t_seconds_bucket\{k="v",le="1"\} 1\n/);
  assert.match(text, /t_seconds_bucket\{k="v",le="\+Inf"\} 2\n/);
  assert.match(text, /t_seconds_count\{k="v"\} 2\n/);
  // Same name twice returns the same family.
  assert.equal(registry.counter("t_total", "help", ["a"]), registry.counter("t_total", "x"));
});

test("sign-in results and areas come from status codes and route patterns", () => {
  assert.equal(stepResult(200, null), "success");
  assert.equal(stepResult(302, "/?oauth_error=state"), "failure");
  assert.equal(stepResult(401, null), "failure");
  assert.equal(stepResult(429, null), "limited");
  assert.equal(stepResult(503, null), "error");
  assert.equal(areaOf("/api/v1/admin/apps/:id"), "admin");
  assert.equal(areaOf("unmatched"), "other");
});

test("long polls and SSE stay out of the latency histogram", () => {
  assert.equal(streamKind("GET", "/api/v1/events", "text/event-stream; charset=utf-8"), "sse");
  assert.equal(streamKind("GET", "/api/v1/gateway-agent/stream", "application/json"), "long_poll");
  assert.equal(streamKind("GET", "/api/v1/connect-bridge/stream", null), "long_poll");
  assert.equal(streamKind("GET", "/api/v1/auth/sign-in/requests/:id", null), "long_poll");
  assert.equal(streamKind("POST", "/api/v1/gateway-agent/report", "application/json"), null);
});

test("event counters exist at 0 before their first event", async () => {
  await import("../src/features/auth/sign-in.ts");
  await import("../src/features/notifications/delivery.ts");
  const text = metrics.render();
  // increase() cannot see a series whose first sample is already 1.
  assert.match(text, /hsulab_portal_auth_steps_total\{step="passkey",result="failure"\} 0\n/);
  assert.match(text, /hsulab_portal_sessions_created_total\{method="passkey",recovery="no"\} 0\n/);
  assert.match(text, /hsulab_portal_sessions_created_total\{method="cli",recovery="no"\} 0\n/);
  assert.match(
    text,
    /hsulab_portal_notification_deliveries_total\{channel="push",state="failed"\} 0\n/,
  );
});

test("/metrics needs the scrape bearer and labels requests by route pattern", async () => {
  assert.equal((await app.request("/api/v1/internal/metrics")).status, 401);
  assert.equal(
    (
      await app.request("/api/v1/internal/metrics", {
        headers: { authorization: "Bearer wrong" },
      })
    ).status,
    401,
  );
  await app.request("/api/v1/no-such-route/123e4567-e89b-12d3-a456-426614174000");
  const response = await app.request("/api/v1/internal/metrics", {
    headers: { authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type") ?? "", /^text\/plain/);
  const text = await response.text();
  assert.match(
    text,
    /hsulab_portal_http_requests_total\{route="unmatched",method="GET",code="404"\}/,
  );
  assert.match(text, /hsulab_portal_process_event_loop_delay_seconds\{quantile="0\.99"\}/);
  // No raw ids ever become label values.
  assert.doesNotMatch(text, /123e4567/);
});

test("mail results are counted without changing what the mailer does", async () => {
  const mailer = observeMailer({
    async sendCode() {
      throw new MailFailure("limited", "429");
    },
    async sendNotice() {},
  });
  await assert.rejects(mailer.sendCode("a@example.com", "123456"), MailFailure);
  await mailer.sendNotice("a@example.com", "s", "t");
  const text = metrics.render();
  assert.match(text, /hsulab_portal_mail_total\{kind="code",result="limited"\} 1/);
  assert.match(text, /hsulab_portal_mail_total\{kind="notice",result="sent"\} 1/);
});

test("gateway access-check results map from status codes", async () => {
  const { checkResult } = await import("../src/features/app-routes/agent-metrics.ts");
  assert.equal(checkResult(200), "allow");
  assert.equal(checkResult(302), "sign_in");
  assert.equal(checkResult(401), "denied");
  assert.equal(checkResult(403), "denied");
  assert.equal(checkResult(429), "limited");
  assert.equal(checkResult(503), "unavailable");
  assert.equal(checkResult(500), "error");
});
