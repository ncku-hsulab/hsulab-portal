import { describe, expect, test } from "bun:test";
import { GestureTracker, HOLD_MS, SWIPE_PX } from "../src/features/terminal/touch-gestures";

const tracker = (cell = 16) => new GestureTracker(() => cell);

describe("touch gestures", () => {
  test("a tap sends nothing; two quick taps send Tab", () => {
    const t = tracker();
    t.down(1, 100, 100, 0);
    expect(t.up(1, 100, 100, 80)).toEqual([]);
    t.down(2, 102, 101, 200);
    expect(t.up(2, 102, 101, 270)).toEqual([{ kind: "tab", x: 102, y: 101 }]);
  });

  test("a slow second tap is not Tab", () => {
    const t = tracker();
    t.down(1, 100, 100, 0);
    t.up(1, 100, 100, 80);
    t.down(2, 100, 100, 1000);
    expect(t.up(2, 100, 100, 1080)).toEqual([]);
  });

  test("a swipe below the threshold is still a tap, not an arrow", () => {
    const t = tracker();
    t.down(1, 100, 100, 0);
    expect(t.move(1, 100, 100 - (SWIPE_PX - 6), 60)).toEqual([]);
    expect(t.up(1, 100, 100 - (SWIPE_PX - 6), 90)).toEqual([]);
  });

  test("a swipe sends one arrow per step in the dominant direction", () => {
    const t = tracker();
    t.down(1, 100, 200, 0);
    const up = t.move(1, 100, 200 - SWIPE_PX - 2, 80);
    expect(up).toEqual([{ kind: "arrow", key: "ArrowUp", x: 100, y: 200 - SWIPE_PX - 2 }]);
    const right = t.move(1, 100 + SWIPE_PX + 2, 200 - SWIPE_PX - 2, 120);
    expect(right[0]).toMatchObject({ kind: "arrow", key: "ArrowRight" });
    expect(t.up(1, 100 + SWIPE_PX + 2, 200 - SWIPE_PX - 2, 140)).toEqual([]);
  });

  test("a still hold never sends arrows (touch-select owns it)", () => {
    const t = tracker();
    t.down(1, 100, 100, 0);
    expect(t.move(1, 100, 100 + SWIPE_PX * 3, HOLD_MS + 10)).toEqual([]);
    expect(t.move(1, 100, 100 + SWIPE_PX * 6, HOLD_MS + 60)).toEqual([]);
  });

  test("two fingers dragging scroll the scrollback by whole lines", () => {
    const t = tracker(16);
    t.down(1, 100, 200, 0);
    t.down(2, 160, 200, 10);
    // Both fingers move up by 40 px: content scrolls toward the newer output (positive lines).
    const out = t.move(1, 100, 160, 40);
    const moved = t.move(2, 160, 160, 50);
    const scrolled = [...out, ...moved].filter((g) => g.kind === "scroll");
    expect(scrolled.reduce((sum, g) => sum + (g.kind === "scroll" ? g.lines : 0), 0)).toBe(2);
    expect(t.up(1, 100, 160, 60)).toEqual([]);
    expect(t.up(2, 160, 160, 70)).toEqual([]);
  });

  test("two fingers spreading apart step the font size up once per 12 %", () => {
    const t = tracker(16);
    t.down(1, 100, 200, 0);
    t.down(2, 140, 200, 10); // 40 px apart
    const grow = t.move(2, 170, 200, 40); // 70 px apart: +75 %
    expect(grow).toContainEqual(expect.objectContaining({ kind: "zoom", step: 1 }));
  });

  test("pinching in steps the font size down", () => {
    const t = tracker(16);
    t.down(1, 100, 200, 0);
    t.down(2, 200, 200, 10); // 100 px apart
    const shrink = t.move(2, 150, 200, 40); // 50 px apart: -50 %
    expect(shrink).toContainEqual(expect.objectContaining({ kind: "zoom", step: -1 }));
  });

  test("a second finger cancels the one-finger gesture", () => {
    const t = tracker();
    t.down(1, 100, 200, 0);
    t.down(2, 200, 200, 20);
    expect(t.up(1, 100, 200, 60)).toEqual([]);
    expect(t.up(2, 200, 200, 70)).toEqual([]);
    // After both lift, a new single tap works again.
    t.down(3, 100, 100, 1000);
    expect(t.up(3, 100, 100, 1050)).toEqual([]);
  });
});
