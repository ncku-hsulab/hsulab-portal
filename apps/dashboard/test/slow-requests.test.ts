import { expect, test } from "bun:test";
import { schemas } from "../src/api/contract";
import {
  pathTemplate,
  resetSlowRequests,
  sendReport,
  type SlowRequest,
} from "../src/lib/slow-requests";

test("paths keep the API's words and lose IDs, names and queries", () => {
  expect(pathTemplate("/api/v1/machines/0b6f8c1e-1111-4111-8111-111111111111/live")).toBe(
    "/api/v1/machines/:id/live",
  );
  expect(pathTemplate("/api/v1/me/passkeys?x=1#y")).toBe("/api/v1/me/passkeys");
  expect(pathTemplate("/api/v1/admin/users/someone@example.org/email")).toBe(
    "/api/v1/admin/users/:id/email",
  );
  expect(pathTemplate("/api/v1/machines/by-name/e2e-1")).toBe("/api/v1/machines/by-name/:id");
  expect(pathTemplate("/api/v1/apps/My%20App/opened")).toBe("/api/v1/apps/:id/opened");
  expect(pathTemplate("/")).toBe("/");
});

const report = (path: string): SlowRequest => ({
  kind: "api",
  method: "GET",
  path,
  status: 200,
  pending: false,
  durationMs: 5_200,
  timing: {
    queued: 4_900,
    dns: 0,
    connect: 0,
    tls: 0,
    ttfb: 250,
    download: 10,
    protocol: "h3",
    transferSize: 812,
  },
  serviceWorker: true,
  visibility: "visible",
  online: true,
  inflight: 3,
  page: "/security/passkeys",
  build: "/assets/index-abc123.js",
});

test("a report fits the API's schema, and each tab sends few and one per path", () => {
  resetSlowRequests();
  expect(schemas.ClientSlowRequest.safeParse(report("/api/v1/me/passkeys")).success).toBe(true);
  expect(
    schemas.ClientSlowRequest.safeParse({ ...report("/api/v1/me/passkeys"), path: "/x?y=1" })
      .success,
  ).toBe(true); // shape only; the API checks the template itself
  const posted: string[] = [];
  const post = (body: string) => posted.push(body);
  const now = 1_000_000;
  expect(sendReport(report("/api/v1/apps"), now, post)).toBe(true);
  expect(sendReport(report("/api/v1/apps"), now + 1, post)).toBe(false);
  for (let index = 0; index < 10; index++)
    sendReport(report(`/api/v1/n${"a".repeat(index)}`), now, post);
  expect(posted).toHaveLength(8);
  // After the window, the same path may report again.
  expect(sendReport(report("/api/v1/apps"), now + 11 * 60_000, post)).toBe(true);
});
