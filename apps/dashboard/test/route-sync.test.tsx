import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { GatewaySync } from "../src/features/app-routes/client";
import { SaveFeedback } from "../src/features/app-routes/components/save-feedback";
import { forgetSave, recordEdit, recordSave } from "../src/features/app-routes/lib/route-saves";
import {
  latestTarget,
  receiptTarget,
  SYNC_GRACE_MS,
  syncStatus,
  waitingStatus,
  withUrlState,
} from "../src/features/app-routes/lib/sync-status";
import { widening } from "../src/features/app-routes/lib/widening";
import { machinePath, upstreamText } from "../src/features/app-routes/components/shared";

const now = Date.parse("2026-11-29T00:00:00Z");
const routeId = "00000000-0000-4000-8000-000000000001";
const agent = (patch: Partial<GatewaySync["agents"][number]> = {}) => ({
  agentId: "gw-a",
  online: true,
  appliedVersion: 7,
  accessGeneration: 40,
  lastSeenAt: new Date(now).toISOString(),
  lastError: null,
  routeErrors: [],
  agentVersion: null,
  outdated: false,
  ...patch,
});
const sync = (patch: Partial<GatewaySync> = {}): GatewaySync => ({
  cursor: "c",
  configVersion: 7,
  configAt: new Date(now - 60_000).toISOString(),
  generation: 40,
  agents: [agent()],
  notServed: [],
  ...patch,
});
const receipt = { revision: 3, configVersion: 7, generation: 40 };
const state = (value: GatewaySync, target = receiptTarget(receipt, now), at = now) =>
  syncStatus(value, target, routeId, at).state;

test("a change is in effect once every online gateway holds its version and generation", () => {
  expect(state(sync())).toBe("applied");
  // Behind on either plane: syncing for five seconds, then lagging with the gateway's name.
  for (const behind of [agent({ appliedVersion: 6 }), agent({ accessGeneration: 39 })]) {
    expect(state(sync({ agents: [behind] }))).toBe("syncing");
    const late = syncStatus(
      sync({ agents: [behind, agent({ agentId: "gw-b" })] }),
      receiptTarget(receipt, now),
      routeId,
      now + SYNC_GRACE_MS,
    );
    expect(late.state).toBe("lagging");
    expect(late.hint).toContain("gw-a");
  }
  // Offline gateways do not hold anything up; with none online there is nothing to know.
  expect(
    state(sync({ agents: [agent(), agent({ agentId: "old", online: false, appliedVersion: 1 })] })),
  ).toBe("applied");
  expect(state(sync({ agents: [agent({ online: false })] }))).toBe("offline");
  expect(state(sync({ agents: [] }))).toBe("offline");
});

test("an online gateway that cannot read the access format says so, offline ones do not", () => {
  const old = agent({ agentId: "gw-old", agentVersion: "v0.1.83", outdated: true });
  const status = syncStatus(
    sync({ agents: [agent(), old] }),
    receiptTarget(receipt, now),
    null,
    now,
  );
  expect(status.state).toBe("outdated");
  expect(status.label).toBe("閘道版本過舊");
  expect(status.hint).toBe("有閘道讀不懂目前的存取資料，請更新閘道映像。");
  expect(state(sync({ agents: [agent(), { ...old, online: false }] }))).toBe("applied");
});

test("routes a gateway cannot serve say so, whatever the versions", () => {
  const wan = syncStatus(
    sync({ agents: [agent({ routeErrors: [{ routeId, code: "wan_disabled" }] })] }),
    receiptTarget(receipt, now),
    routeId,
    now,
  );
  expect(wan.state).toBe("unserved");
  expect(wan.label).toBe("這個閘道無法提供這個網址");
  expect(wan.hint).toContain("WAN");
  expect(state(sync({ notServed: [{ routeId, code: "invalid_config" }] }))).toBe("unserved");
  const outside = syncStatus(
    sync({ notServed: [{ routeId, code: "network_not_approved" }] }),
    receiptTarget(receipt, now),
    routeId,
    now,
  );
  expect(outside.state).toBe("unserved");
  expect(outside.label).toBe("目的地不在可轉送網段");
  expect(
    syncStatus(sync(), { configVersion: null, generation: null, since: now }, routeId, now).state,
  ).toBe("unconfigured");
});

test("a route waiting for its machine is a quiet word with the details behind ⓘ", () => {
  const waiting = syncStatus(
    sync({ notServed: [{ routeId, code: "service_not_public" }] }),
    receiptTarget(receipt, now),
    routeId,
    now,
  );
  expect([waiting.state, waiting.label, waiting.tone]).toEqual([
    "waiting",
    "等待機器確認",
    "neutral",
  ]);
  expect(waiting.hint).toContain("自動生效");
  // Not the machine's owner is a fact about the route, not a warning: quiet, details behind ⓘ.
  expect(waitingStatus("machine_owner_required")).toMatchObject({
    label: "不是機器擁有者",
    tone: "neutral",
  });
  // Answered before its compile finished: the newest version stands in, not "unconfigured".
  const compiling = receiptTarget({ ...receipt, configVersion: null, change: 12 }, now);
  expect(syncStatus(sync(), compiling, routeId, now).state).toBe("applied");
  expect(syncStatus(sync({ configVersion: 8 }), compiling, routeId, now).state).toBe("syncing");
});

test("machine routes: no relay is unserved, a dropped direct path is served through the tunnel", () => {
  const relay = syncStatus(
    sync({ agents: [agent({ routeErrors: [{ routeId, code: "relay_not_configured" }] })] }),
    receiptTarget(receipt, now),
    routeId,
    now,
  );
  expect(relay.state).toBe("unserved");
  expect(relay.hint).toContain("中繼");
  const tunnel = syncStatus(
    sync({ agents: [agent({ routeErrors: [{ routeId, code: "direct_unavailable" }] })] }),
    receiptTarget(receipt, now),
    routeId,
    now,
  );
  expect(tunnel.state).toBe("applied");
  expect(tunnel.label).toBe("已生效 · 經中繼");
  expect(tunnel.hint).toContain("gw-a");
});

test("machine targets read as one line and show the current path", () => {
  const machine = {
    machineId: "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10",
    service: "jupyter",
    mode: "AUTO" as const,
    directCandidate: "10.70.20.5:8888",
  };
  expect(upstreamText({ upstream: null, machine })).toBe("機器 7d1f4c52 · jupyter · 自動");
  expect(machinePath(machine)).toBe("直連 10.70.20.5:8888，連不到時經中繼");
  expect(machinePath({ ...machine, mode: "DIRECT" })).toBe("直連 10.70.20.5:8888");
  expect(machinePath({ ...machine, directCandidate: null })).toContain("經中繼");
  expect(machinePath({ ...machine, mode: "TUNNEL" })).toContain("經中繼");
  expect(
    upstreamText({ upstream: { scheme: "http", host: "10.0.0.1", port: 80, insecure: false } }),
  ).toBe("http://10.0.0.1:80");
});

test("without a save only the configuration version counts", () => {
  // Access generations move with every sign-in; the route page does not flicker for them.
  const target = latestTarget(sync(), now);
  expect(target.generation).toBeNull();
  expect(state(sync({ agents: [agent({ accessGeneration: 1 })] }), target)).toBe("applied");
  expect(state(sync({ agents: [agent({ appliedVersion: 6 })] }), target)).toBe("lagging");
});

test("widening changes are named; narrowing ones are not", () => {
  const policy = (
    mode: "PUBLIC" | "SIGN_IN",
    members: boolean,
    rolesOnly: boolean,
    externals = false,
  ) => ({
    mode,
    members: { enabled: members, rolesOnly },
    externals: { enabled: externals },
  });
  const roles = policy("SIGN_IN", true, true);
  const base = {
    access: roles,
    ingress: "INTERNAL" as const,
    sourceAllowlist: ["140.116.0.0/16"],
    hostnameLabel: "notebook",
    rules: [{ prefix: "/api", methods: [], mode: "TOKEN" as const }],
  };
  expect(widening(base, base)).toEqual([]);
  expect(widening(base, { ...base, access: policy("PUBLIC", true, true) })).toEqual(["public"]);
  expect(widening(base, { ...base, ingress: "WAN" })).toEqual(["wan"]);
  expect(widening(base, { ...base, access: policy("SIGN_IN", true, false) })).toEqual([
    "roles_removed",
  ]);
  expect(widening(base, { ...base, access: policy("SIGN_IN", true, true, true) })).toEqual([
    "externals_added",
  ]);
  const externalsOnly = { ...base, access: policy("SIGN_IN", false, true, true) };
  expect(widening(externalsOnly, base)).toEqual(["members_added"]);
  expect(widening(base, { ...base, sourceAllowlist: [] })).toEqual(["allowlist_removed"]);
  expect(widening(base, { ...base, sourceAllowlist: ["140.116.0.0/16", "8.8.8.8/32"] })).toEqual([
    "allowlist_widened",
  ]);
  expect(
    widening(base, { ...base, rules: [{ prefix: "/api", methods: [], mode: "PUBLIC" }] }),
  ).toEqual(["public_paths"]);
  expect(widening(base, { ...base, hostnameLabel: "nb" })).toEqual(["hostname"]);
  // Narrowing: to roles, to internal, adding an allowlist, fewer allowed networks or people.
  const open = {
    ...base,
    access: policy("SIGN_IN", true, false, true),
    ingress: "WAN" as const,
    sourceAllowlist: [],
  };
  expect(widening(open, { ...open, access: roles })).toEqual([]);
  expect(widening(open, { ...open, ingress: "INTERNAL" })).toEqual([]);
  expect(widening(open, { ...open, sourceAllowlist: ["140.116.0.0/16"] })).toEqual([]);
  expect(widening(base, { ...base, sourceAllowlist: [] }).includes("allowlist_widened")).toBe(
    false,
  );
});

const realNow = Date.now;
afterEach(() => {
  Date.now = realNow;
  forgetSave(routeId);
});
const route = {
  id: routeId,
  hostname: "notebook.apps.hsulab.test",
  enabled: true,
  machine: null,
};
const rendered = (node: ReactNode) =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>,
  );

test("save feedback: 已生效 with a ten-second 復原, then it goes", () => {
  Date.now = () => now;
  recordEdit(routeId, receipt, 2);
  const fresh = rendered(<SaveFeedback route={route} sync={sync()} />);
  expect(fresh).toContain("已儲存 · 已生效");
  expect(fresh).toContain("復原 (10)");
  Date.now = () => now + 7_200;
  // The ticker starts from the render time; the countdown follows Date.now on render.
  const later = rendered(<SaveFeedback route={route} sync={sync()} />);
  expect(later).toContain("復原 (3)");
  Date.now = () => now + 10_500;
  expect(rendered(<SaveFeedback route={route} sync={sync()} />)).toBe("");
  // A lagging gateway keeps the line (without 復原) until it catches up.
  const lagging = rendered(
    <SaveFeedback route={route} sync={sync({ agents: [agent({ appliedVersion: 6 })] })} />,
  );
  expect(lagging).toContain("閘道尚未同步");
  expect(lagging).not.toContain("復原");
});

test("save feedback: nothing to undo when nothing changed, and an undo offers no undo", () => {
  Date.now = () => now;
  recordEdit(routeId, { ...receipt, revision: 2 }, 2);
  expect(rendered(<SaveFeedback route={route} sync={sync()} />)).not.toContain("復原");
  recordSave({ routeId, receipt, label: "已復原", undo: null });
  const undone = rendered(<SaveFeedback route={route} sync={sync()} />);
  expect(undone).toContain("已復原 · 已生效");
  expect(undone).not.toContain("復原 (");
});

test("a URL its machine has yet to allow never reads 已生效, and a real problem is said first", () => {
  const applied = syncStatus(sync(), receiptTarget(receipt, now), routeId, now);
  expect(withUrlState(applied, "ready")).toBe(applied);
  expect(withUrlState(applied, "unfinished")).toMatchObject({
    state: "unfinished",
    label: "還差一步",
    tone: "warn",
  });
  expect(withUrlState(waitingStatus("service_not_public"), "no-service").state).toBe("unfinished");
  // The gateway has only the direct address: applied, and it says there is nothing behind it.
  expect(withUrlState(applied, "direct-only")).toMatchObject({
    state: "applied",
    label: "已生效 · 只靠直連",
    tone: "neutral",
  });
  expect(withUrlState(applied, "unknown")).toBe(applied);
  const notOwner = waitingStatus("machine_owner_required");
  expect(withUrlState(notOwner, "unfinished")).toBe(notOwner);
  const offline = syncStatus(sync({ agents: [] }), receiptTarget(receipt, now), routeId, now);
  expect(withUrlState(offline, "unfinished")).toBe(offline);
});
