import { describe, expect, test } from "bun:test";
import type { AuditEvent } from "@/api/contract";
import {
  backupTile,
  consoleAttention,
  importantActivity,
  isImportantEvent,
  serviceTile,
} from "../src/features/overview/model";

const now = Date.UTC(2026, 11, 9, 12);
const hoursAgo = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
const event = (action: string, outcome = "success") =>
  ({ action, outcome }) as Pick<AuditEvent, "action" | "outcome">;

describe("需要處理", () => {
  test("firing alerts lead to the status page; critical is the problem tone, warning the caution tone", () => {
    const items = consoleAttention({
      firingAlerts: [
        {
          id: "g1",
          severity: "critical",
          title: "每日備份沒有成功",
          summary: "3 天前",
          count: 3,
          since: hoursAgo(5),
        },
        {
          id: "g2",
          severity: "warning",
          title: "憑證快到期",
          summary: "",
          count: 1,
          since: hoursAgo(1),
        },
      ],
      pendingUsers: null,
      sync: null,
      services: null,
    });
    expect(items).toEqual([
      {
        id: "alert-g1",
        tone: "bad",
        title: "每日備份沒有成功等 3 項",
        detail: "3 天前",
        href: "/status",
        action: "查看",
      },
      {
        id: "alert-g2",
        tone: "warn",
        title: "憑證快到期",
        detail: undefined,
        href: "/status",
        action: "查看",
      },
    ]);
  });

  test("no answer from a read adds nothing rather than a guess", () => {
    expect(
      consoleAttention({ firingAlerts: null, pendingUsers: null, sync: null, services: null }),
    ).toEqual([]);
  });
});

describe("最近活動", () => {
  test("changes, approvals and failures count; routine sign-ins and dashboard noise do not", () => {
    expect(isImportantEvent(event("auth.device_approval.approve"))).toBe(true);
    expect(isImportantEvent(event("app_route.update"))).toBe(true);
    expect(isImportantEvent(event("passkey.revoke"))).toBe(true);
    expect(isImportantEvent(event("nas.password", "failure"))).toBe(true);
    expect(isImportantEvent(event("auth.login"))).toBe(false);
    expect(isImportantEvent(event("auth.passkey"))).toBe(false);
    expect(isImportantEvent(event("dashboard.slow_request"))).toBe(false);
    expect(isImportantEvent(event("dashboard.route_error", "failure"))).toBe(false);
    expect(isImportantEvent(event("api.rate_limited"))).toBe(false);
  });

  test("keeps the newest order and at most four", () => {
    const events = [
      event("auth.login"),
      event("user.update"),
      event("application.update"),
      event("mailbox.create"),
      event("admin.mfa.reset"),
      event("nas.sync"),
    ];
    expect(importantActivity(events).map((item) => item.action)).toEqual([
      "user.update",
      "application.update",
      "mailbox.create",
      "admin.mfa.reset",
    ]);
  });
});

describe("tiles", () => {
  test("服務: count monitored; only a down service is a problem", () => {
    expect(serviceTile({ status: "ready", services: [{ state: "up" }, { state: "up" }] })).toEqual({
      value: "2",
      unit: "個服務",
      footnote: "全部正常",
      tone: "quiet",
    });
    expect(
      serviceTile({ status: "ready", services: [{ state: "down" }, { state: "unknown" }] }),
    ).toMatchObject({ value: "2", footnote: "1 個無法連線", tone: "bad" });
    expect(serviceTile({ status: "ready", services: null })).toEqual({
      value: "—",
      footnote: "尚未設定服務監控",
    });
    expect(serviceTile({ status: "loading", services: null })).toEqual({ value: "…" });
  });

  test("備份: the daily copy is shown; any stale schedule turns the tile to the problem tone", () => {
    const fresh = backupTile(
      {
        status: "ready",
        schedules: [
          { name: "hourly", lastSuccessAt: hoursAgo(0.5) },
          { name: "daily", lastSuccessAt: hoursAgo(3) },
        ],
      },
      now,
    );
    expect(fresh).toEqual({
      value: "3 小時前",
      footnote: "每小時 30 分鐘前 · 每日 3 小時前",
      tone: "quiet",
    });
    const stale = backupTile(
      {
        status: "ready",
        schedules: [
          { name: "hourly", lastSuccessAt: hoursAgo(0.5) },
          { name: "daily", lastSuccessAt: hoursAgo(30) },
        ],
      },
      now,
    );
    expect(stale).toMatchObject({ value: "30 小時前", tone: "bad" });
    expect(stale.footnote).toContain("每日 30 小時前");
    expect(backupTile({ status: "ready", schedules: null }, now)).toEqual({
      value: "—",
      footnote: "尚未設定監控",
    });
    expect(backupTile({ status: "error", schedules: null }, now)).toEqual({
      value: "—",
      footnote: "暫時無法載入",
    });
  });
});
