import { expect, test } from "bun:test";
import { areaPath, linePath } from "../src/features/operations/status/charts";
import { parseView, viewPath } from "../src/features/operations/status/view-path";
import {
  byDay,
  byNamespace,
  bytesText,
  certificate,
  chartCeiling,
  coresText,
  incidentTotals,
  overallUptime,
  rateText,
  seriesStats,
  slotWindow,
  windowText,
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

test("the summary's 30-day figure is the mean of the services that have one", () => {
  const month = (value: number | null) => ({ uptime: { month: value } });
  expect(overallUptime([month(1), month(0.9996), month(null)])).toBeCloseTo(0.9998, 6);
  expect(overallUptime([month(null)])).toBeNull();
  expect(overallUptime([])).toBeNull();
});

test("bytes, rates and millicores read the way Kubernetes admins expect", () => {
  expect(bytesText(912_203_776)).toBe("870 MiB");
  expect(bytesText(16_765_632_512)).toBe("15.6 GiB");
  expect(bytesText(512)).toBe("512 B");
  expect(bytesText(null)).toBe("—");
  expect(rateText(5904.6)).toBe("5.77 KiB/s");
  expect(coresText(0.0192702)).toBe("19m");
  expect(coresText(0.0000003)).toBe("<1m");
  expect(coresText(0)).toBe("0m");
  expect(coresText(1.25)).toBe("1250m");
});

test("slot windows end at the series end and step back one slot at a time", () => {
  const end = Date.parse("2026-11-28T12:00:00Z");
  expect(slotWindow(end, 900, 96, 95)).toEqual({ start: end - 900_000, end });
  expect(slotWindow(end, 900, 96, 0)).toEqual({
    start: end - 96 * 900_000,
    end: end - 95 * 900_000,
  });
  const local = new Date(2026, 10, 27, 14, 0).getTime();
  // The year shows only outside the current one.
  expect(windowText(local, local + 15 * 60_000)).toEndWith("11/27 14:00–14:15");
  expect(windowText(local, local + 24 * 3600_000)).toEndWith("11/27 14:00–11/28 14:00");
});

test("series statistics skip gaps", () => {
  expect(seriesStats([null, 80, 120, null, 100])).toEqual({
    min: 80,
    max: 120,
    mean: 100,
    latest: 100,
  });
  expect(seriesStats([null, null])).toBeNull();
});

test("chart paths lift the pen at gaps and still draw a lone point", () => {
  expect(linePath([0, 50, 100], 300, 100, 100)).toBe("M50.0,100.0L150.0,50.0L250.0,0.0");
  expect(linePath([10, null, 10, 10], 400, 100, 100)).toBe("M50.0,90.0h0.1M250.0,90.0L350.0,90.0");
  expect(linePath([null, null], 100, 10, 1)).toBe("");
  expect(linePath([500], 100, 100, 100)).toBe("M50.0,0.0h0.1");
});

test("incidents group by local day and add up", () => {
  const incident = (start: string, end: string | null, seconds: number) => ({
    start,
    end,
    seconds,
  });
  const list = [
    incident(new Date(2026, 10, 27, 23, 50).toISOString(), null, 600),
    incident(
      new Date(2026, 10, 27, 9, 0).toISOString(),
      new Date(2026, 10, 27, 9, 5).toISOString(),
      300,
    ),
    incident(
      new Date(2026, 10, 25, 9, 0).toISOString(),
      new Date(2026, 10, 25, 10, 0).toISOString(),
      3600,
    ),
  ];
  const days = byDay(list);
  expect(days.map((day) => day.items.length)).toEqual([2, 1]);
  expect(days[0]!.day).toContain("27");
  expect(incidentTotals(list)).toEqual({ count: 3, seconds: 4500, ongoing: 1 });
  expect(
    byNamespace([{ namespace: "a" }, { namespace: "b" }, { namespace: "a" }]).map((g) => [
      g.namespace,
      g.items.length,
    ]),
  ).toEqual([
    ["a", 2],
    ["b", 1],
  ]);
});

test("tabs and the chosen period live in the URL", () => {
  expect(parseView("/status", "")).toEqual({ name: "tab", tab: "services" });
  expect(parseView("/status/cluster", "")).toEqual({ name: "tab", tab: "cluster" });
  expect(parseView("/status/incidents", "")).toEqual({ name: "tab", tab: "incidents" });
  expect(parseView("/status/portal", "?range=7d")).toEqual({
    name: "service",
    id: "portal",
    range: "7d",
  });
  expect(parseView("/status/portal", "?range=1y")).toEqual({
    name: "service",
    id: "portal",
    range: "24h",
  });
  expect(parseView("/status/portal/latency", "?range=7d")).toEqual({
    name: "service",
    id: "portal",
    range: "7d",
    tab: "latency",
  });
  expect(parseView("/status/portal/nope", "")).toEqual({
    name: "service",
    id: "portal",
    range: "24h",
  });
  expect(viewPath({ name: "service", id: "portal", range: "7d", tab: "incidents" })).toBe(
    "/status/portal/incidents?range=7d",
  );
  expect(viewPath({ name: "tab", tab: "incidents" })).toBe("/status/incidents");
  expect(viewPath({ name: "service", id: "portal", range: "24h" })).toBe("/status/portal");
  expect(viewPath({ name: "service", id: "route-1", range: "30d" })).toBe(
    "/status/route-1?range=30d",
  );
});

test("the area under a chart line closes each run at the baseline and skips lone points", () => {
  expect(areaPath([0, 50, 100], 300, 100, 100)).toBe(
    "M50.0,100.0L150.0,50.0L250.0,0.0L250.0,100L50.0,100Z",
  );
  expect(areaPath([10, null, 10, 10], 400, 100, 100)).toBe(
    "M250.0,90.0L350.0,90.0L350.0,100L250.0,100Z",
  );
  expect(areaPath([null, 5], 200, 10, 10)).toBe("");
});
