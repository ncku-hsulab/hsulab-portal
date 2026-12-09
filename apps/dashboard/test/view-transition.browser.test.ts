import { expect, test } from "bun:test";
import { chrome, fixtureTimeout, pkg, runFixture } from "./browser-fixture";

/*
 * Regression (2026-12-02, reported from an iPhone): tapping quickly between pages sometimes left
 * a blank screen: a view tapped away from while it was still animating could stay transparent
 * and hold back the next one (AnimatePresence, mode "wait").
 * Views now only enter; this drives rapid taps through nested transitions and checks that the
 * current view, and only it, ends visible and in place.
 */
test.skipIf(!chrome)(
  "rapid taps always end on the current view, visible and in place",
  async () => {
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { LazyMotion, domMax } from "motion/react";
import { ViewTransition } from ${pkg("view-transition")};
const control = {};
// As in the app: a page-level transition, and a section's own transition inside one page.
function Host() {
  const [view, setView] = useState({ key: "a", depth: 0 });
  control.set = setView;
  return (
    <LazyMotion features={domMax}>
      <ViewTransition viewKey={view.key === "c" ? "other" : "section"} depth={0}>
        {view.key === "c" ? (
          <p>other</p>
        ) : (
          <ViewTransition viewKey={"inner-" + view.key} depth={view.depth}>
            <p style={{ height: 400 }}>{view.key}</p>
          </ViewTransition>
        )}
      </ViewTransition>
    </LazyMotion>
  );
}
createRoot(document.getElementById("root")).render(<Host />);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// A fixed tap sequence (seeded), so every run, fast or slow machine, taps the same way.
let seed = 20261204;
const random = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const keys = [["a", 0], ["b", 1], ["c", 0]];
/** Why the page is not settled on \`expected\` yet, or null when it is. */
function unsettled(expected) {
  const outer = [...document.querySelectorAll("#root > div > [data-view-key]")];
  if (outer.length !== 1 || outer[0].dataset.viewKey !== expected)
    return "showing " + outer.map((view) => view.dataset.viewKey).join(",") + ", expected " + expected;
  for (const view of document.querySelectorAll("[data-view-key]")) {
    const style = getComputedStyle(view);
    if (style.opacity !== "1" || style.transform !== "none")
      return view.dataset.viewKey + " stuck at opacity " + style.opacity + ", " + style.transform;
  }
  return null;
}
try {
  await pause(400);
  for (let round = 0; round < 10; round++) {
    // Taps 10–130 ms apart: each lands before the previous transition has finished.
    let last;
    for (let tap = 0; tap < 6; tap++) {
      last = keys[Math.floor(random() * keys.length)];
      control.set({ key: last[0], depth: last[1] });
      await pause(10 + random() * 120);
    }
    // Settled as soon as it is (no fixed wait); a view still wrong after 2 s is the bug.
    const expected = last[0] === "c" ? "other" : "section";
    const deadline = performance.now() + 2000;
    let problem = unsettled(expected);
    while (problem && performance.now() < deadline) {
      await pause(50);
      problem = unsettled(expected);
    }
    if (problem) throw new Error("round " + round + ": " + problem);
  }
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      ["375,812"],
    );
    expect(results).toEqual(["PASS"]);
  },
  // The check itself is about 5 s of taps (each round fails within 2 s if a view sticks); the
  // fixture bounds the build, Chrome's start and the page separately (see fixtureTimeout).
  fixtureTimeout(),
);
