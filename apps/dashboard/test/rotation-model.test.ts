import { describe, expect, test } from "bun:test";
import {
  previousEnds,
  previousWorks,
  ROTATION_OVERLAP_HOURS,
} from "../src/features/access-tokens/rotation-model";

describe("輪替", () => {
  test("the old secret keeps working for a day, like the server's maximum", () => {
    expect(ROTATION_OVERLAP_HOURS).toBe(24);
  });

  test("the old secret's row shows only while it still works", () => {
    const now = Date.parse("2026-12-06T10:00:00Z");
    expect(previousWorks(null, now)).toBe(false);
    expect(previousWorks("2026-12-07T10:00:00Z", now)).toBe(true);
    expect(previousWorks("2026-12-06T10:00:00Z", now)).toBe(false);
    expect(previousWorks("2026-12-06T09:59:59Z", now)).toBe(false);
  });

  test("its end reads as a date and a time", () => {
    const label = previousEnds("2026-12-07T06:30:00Z");
    expect(label).toMatch(/12\/7|12月7日/);
    expect(label).toMatch(/30/);
  });
});
