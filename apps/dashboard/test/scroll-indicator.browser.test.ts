import { expect, test } from "bun:test";
import { edgeInsets, thumbGeometry } from "@ncku-hsulab/ui/scroll-indicator";
import { chrome, fixtureTimeout, pkg, runFixture, source } from "./browser-fixture";

test("the indicator runs between the bars pinned at the edges", () => {
  const view = { top: 56, bottom: 747 };
  // Nothing pinned: the whole height.
  expect(edgeInsets(view.top, view.bottom, [])).toEqual({ top: 0, bottom: 0 });
  // A toolbar further down the page, not pinned yet: not counted.
  expect(edgeInsets(view.top, view.bottom, [{ top: 68, bottom: 124 }])).toEqual({
    top: 0,
    bottom: 0,
  });
  // A stack pinned at the top (title bar, then a tab row) and a save bar at the bottom.
  const bars = [
    { top: 104, bottom: 148 },
    { top: 56, bottom: 104 },
    { top: 700, bottom: 747 },
  ];
  expect(edgeInsets(view.top, view.bottom, bars)).toEqual({ top: 92, bottom: 47 });
  // A bar scrolling away under the title bar: only the part below the title bar counts.
  expect(
    edgeInsets(0, 700, [
      { top: 0, bottom: 48 },
      { top: -36, bottom: 16 },
    ]),
  ).toEqual({
    top: 48,
    bottom: 0,
  });
});

test("the thumb's length follows the share shown; none when the content fits", () => {
  expect(
    thumbGeometry({ scrollTop: 0, scrollHeight: 700, clientHeight: 700, trackLength: 600 }),
  ).toBeNull();
  expect(
    thumbGeometry({ scrollTop: 0, scrollHeight: 2000, clientHeight: 1000, trackLength: 600 }),
  ).toEqual({ length: 300, offset: 0 });
  expect(
    thumbGeometry({ scrollTop: 1000, scrollHeight: 2000, clientHeight: 1000, trackLength: 600 }),
  ).toEqual({ length: 300, offset: 300 });
  // Very long content: never shorter than a finger can see.
  expect(
    thumbGeometry({ scrollTop: 0, scrollHeight: 1e6, clientHeight: 500, trackLength: 400 })!.length,
  ).toBe(32);
});

/* In a real browser: the rail starts under a pinned sticky bar, and dragging the thumb scrolls. */
test.skipIf(!chrome)(
  "the indicator starts below a pinned bar and its thumb drags the content",
  async () => {
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { useRef } from "react";
import { ScrollIndicator } from ${pkg("scroll-indicator")};

function Host() {
  const scroller = useRef(null);
  return (
    <div style={{ position: "relative", height: 600, display: "flex", flexDirection: "column" }}>
      <div ref={scroller} id="s" style={{ flex: 1, minHeight: 0, overflow: "auto", scrollbarWidth: "none" }}>
        <div style={{ height: 100 }}>title</div>
        <div data-scroll-inset="" style={{ position: "sticky", top: 0, height: 50, background: "white" }}>bar</div>
        <div style={{ height: 3000 }}>rows</div>
      </div>
      <ScrollIndicator target={scroller} />
    </div>
  );
}
// The fixture has no Tailwind: the rail's own placement (absolute, at the right edge).
const css = document.createElement("style");
css.textContent = "#s + div { position: absolute; right: 0; width: 12px; padding: 2px 0 } #s + div > div { width: 6px }";
document.head.append(css);
createRoot(document.getElementById("root")).render(<Host />);
const frames = (count) => new Promise((resolve) => {
  const step = () => (--count <= 0 ? resolve() : requestAnimationFrame(step));
  requestAnimationFrame(step);
});
function expectEqual(actual, expected, what) {
  if (actual !== expected) throw new Error(what + ": " + actual + ", expected " + expected);
}
try {
  await frames(3);
  const scroller = document.getElementById("s");
  const rail = scroller.nextElementSibling;
  const thumb = rail.firstElementChild;
  expectEqual(rail.hidden, false, "rail hidden");
  expectEqual(Math.round(rail.getBoundingClientRect().top), 0, "rail top before the bar pins");
  scroller.scrollTop = 500;
  await frames(3);
  expectEqual(Math.round(rail.getBoundingClientRect().top), 50, "rail top under the pinned bar");
  if (thumb.getBoundingClientRect().top < 52) throw new Error("thumb under the bar");
  // Drag the thumb 100 px down: the content moves by the same share of its range.
  const box = thumb.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const at = (type, y) => thumb.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, button: 0, clientX: x, clientY: y, isPrimary: true, pointerType: "mouse" }));
  at("pointerdown", box.top + 5);
  at("pointermove", box.top + 105);
  at("pointerup", box.top + 105);
  if (!(scroller.scrollTop > 500)) throw new Error("drag did not scroll: " + scroller.scrollTop);
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      ["1280,800"],
    );
    expect(results).toEqual(["PASS"]);
  },
  fixtureTimeout(),
);
