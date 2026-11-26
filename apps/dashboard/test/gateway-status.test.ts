import { expect, test } from "bun:test";
import type { AppRoutesOverview } from "../src/features/app-routes/client";
import { gatewayStatus } from "../src/features/app-routes/lib/gateway-status";

const now = Date.parse("2026-11-10T00:00:00Z");
const gateway = {
  agentId: "current",
  online: true,
  lastSeenAt: new Date(now).toISOString(),
  appliedVersion: 3,
  lastError: null,
  certificateNotAfter: null,
};
const data: AppRoutesOverview = {
  configured: true,
  wanConfigured: false,
  wanAddress: null,
  allowAnyUpstream: true,
  upstreamPolicyChanged: false,
  othersPending: false,
  suffix: "apps.example.test",
  internalSuffix: null,
  roles: [],
  networks: [],
  routes: [],
  changes: [],
  published: { version: 3, publishedAt: new Date(now - 10_000).toISOString() },
  gateways: [gateway],
};

test("retired errors do not turn an applied current service into a failure", () => {
  const retired = {
    ...gateway,
    agentId: "retired",
    online: false,
    lastError: "unreachable",
    appliedVersion: 1,
  };
  expect(gatewayStatus({ ...data, gateways: [retired, gateway] }, now).state).toBe("applied");
  expect(
    gatewayStatus(
      {
        ...data,
        changes: [
          {
            routeId: "draft",
            hostname: "new.example.test",
            kind: "added",
            fields: [],
            details: [],
          },
        ],
      },
      now,
    ).state,
  ).toBe("applied");
});

test("saved publication and agent acknowledgement remain distinct", () => {
  expect(gatewayStatus({ ...data, published: null }, now).state).toBe("idle");
  const waiting = { ...data, gateways: [{ ...gateway, appliedVersion: 2 }] };
  expect(gatewayStatus(waiting, now).label).toBe("等待服務載入");
  expect(gatewayStatus(waiting, now + 60_000).label).toBe("套用尚未完成");
  expect(gatewayStatus(waiting, now).hint).toContain("不需重複套用");
});

test("current errors, missing configuration and stale cached heartbeats cannot claim success", () => {
  expect(
    gatewayStatus({ ...data, gateways: [{ ...gateway, lastError: "bad signature" }] }, now).state,
  ).toBe("error");
  expect(gatewayStatus({ ...data, configured: false }, now).state).toBe("unconfigured");
  expect(gatewayStatus({ ...data, gateways: [] }, now).state).toBe("offline");
  expect(gatewayStatus(data, now + 120_000).state).toBe("offline");
  expect(
    gatewayStatus(
      { ...data, gateways: [gateway, { ...gateway, agentId: "other", appliedVersion: 2 }] },
      now,
    ).state,
  ).toBe("applying");
});
