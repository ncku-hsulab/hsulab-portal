import { expect, test } from "bun:test";
import {
  certificate,
  chartCeiling,
  durationText,
  latencyText,
  overallSummary,
  percent,
  slotTone,
  usageTone,
} from "../src/features/operations/status/model";

const up = { state: "up" as const };
const down = { state: "down" as const };
const unknown = { state: "unknown" as const };

test("the summary line says whether anything needs attention", () => {
  expect(overallSummary([up, up])).toEqual({ text: "全部正常", tone: "good" });
  expect(overallSummary([up, down, down])).toEqual({ text: "2 個服務異常", tone: "bad" });
  expect(overallSummary([up, unknown])).toEqual({ text: "其餘正常，1 個尚無資料", tone: "good" });
  expect(overallSummary([unknown])).toEqual({ text: "尚未收到檢查結果", tone: "none" });
  expect(overallSummary([])).toEqual({ text: "沒有要監控的服務", tone: "none" });
});

test("uptime never rounds up to a perfect 100%", () => {
  expect(percent(1)).toBe("100%");
  expect(percent(0.99996)).toBe("99.99%");
  expect(percent(0.5)).toBe("50.00%");
  expect(percent(null)).toBe("—");
});

test("history slots, latency, durations and certificates read plainly", () => {
  expect([1, 0.97, 0.5, null].map(slotTone)).toEqual(["good", "warn", "bad", "none"]);
  expect(latencyText(82)).toBe("82 ms");
  expect(latencyText(1250)).toBe("1.3 s");
  expect(latencyText(null)).toBe("—");
  expect(durationText(30)).toBe("1 分鐘");
  expect(durationText(5400)).toBe("1 小時 30 分");
  expect(durationText(2 * 86_400 + 3 * 3600)).toBe("2 天 3 小時");
  const now = Date.parse("2026-11-28T00:00:00Z");
  expect(certificate("2027-01-27T00:00:00Z", now)).toEqual({ text: "60 天後到期", tone: "good" });
  expect(certificate("2026-12-05T12:00:00Z", now)).toEqual({ text: "7 天後到期", tone: "warn" });
  expect(certificate("2026-11-27T00:00:00Z", now).tone).toBe("bad");
  expect(certificate(null, now).text).toBe("—");
  expect([0.5, 0.85, 0.95, null].map(usageTone)).toEqual(["good", "warn", "bad", "none"]);
});

test("the latency chart scale is a round number above the highest point", () => {
  expect(chartCeiling([82, 140, null])).toBe(200);
  expect(chartCeiling([1200])).toBe(2000);
  expect(chartCeiling([null])).toBe(100);
  expect(chartCeiling([45])).toBe(50);
});
