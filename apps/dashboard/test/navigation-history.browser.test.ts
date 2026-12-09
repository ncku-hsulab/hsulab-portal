import { expect, test } from "bun:test";
import { classifyTraverse } from "@ncku-hsulab/ui/navigation/history";
import { chrome, fixtureTimeout, pkg, runFixture, source } from "./browser-fixture";

test("only the app's own back animates; a swipe or the browser's buttons never do", () => {
  const at = (index: number) => ({ key: String(index), index });
  // The nav bar's ‹ (appBack): a back transition.
  expect(classifyTraverse(at(3), at(2), true, false)).toEqual({ animate: true, direction: -1 });
  // iOS edge swipe / browser back: the system has shown the page already.
  expect(classifyTraverse(at(3), at(2), false, false)).toEqual({ animate: false, direction: -1 });
  expect(classifyTraverse(at(3), at(2), true, true)).toEqual({ animate: false, direction: -1 });
  // Browser forward.
  expect(classifyTraverse(at(2), at(3), false, false)).toEqual({ animate: false, direction: 1 });
});

/*
 * The navigation module in a real browser: a list page, a detail page pushed over it, then back
 * three ways (browser back, the app's back, and back to a page whose content arrives late). The
 * page must come back where it was (the shell's scroll area and an inner pane), still for a
 * browser back, sliding back only for the app's own.
 */
test.skipIf(!chrome)(
  "back restores scroll positions and animates only the app's own back",
  async () => {
    const results = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { LazyMotion, domMax } from "motion/react";
import { ViewTransition } from ${pkg("view-transition")};
import { installNavigation, pushUrl, appBack, navigationMotion } from ${pkg("navigation/history")};

installNavigation();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const frames = (count) => new Promise((resolve) => {
  const step = () => (--count <= 0 ? resolve() : requestAnimationFrame(step));
  requestAnimationFrame(step);
});
const popped = () => new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));

// The list's rows arrive late after back, as a slow read would (the cache was cleared).
let slowList = false;
function List() {
  const [rows, setRows] = useState(slowList ? 3 : 200);
  useEffect(() => {
    if (rows < 200) setTimeout(() => setRows(200), 250);
  }, [rows]);
  return (
    <div>
      <div data-scroll-memory="pane" style={{ height: 200, overflow: "auto" }}>
        <div style={{ height: 2000 }}>pane</div>
      </div>
      {Array.from({ length: rows }, (_, index) => <p key={index} style={{ height: 40, margin: 0 }}>row {index}</p>)}
    </div>
  );
}
function Host() {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const follow = () => setPath(location.pathname);
    window.addEventListener("popstate", follow);
    window.addEventListener("app:path", follow);
    return () => {
      window.removeEventListener("popstate", follow);
      window.removeEventListener("app:path", follow);
    };
  }, []);
  return (
    <LazyMotion features={domMax}>
      <div id="app-scroll" style={{ height: 600, overflow: "auto" }}>
        <ViewTransition viewKey={path} depth={path === "/" ? 0 : 1}>
          {path === "/" ? <List /> : <p style={{ height: 300 }}>detail</p>}
        </ViewTransition>
      </div>
    </LazyMotion>
  );
}
createRoot(document.getElementById("root")).render(<Host />);
const open = (url) => { pushUrl(url); window.dispatchEvent(new Event("app:path")); };
const root = () => document.getElementById("app-scroll");
const pane = () => document.querySelector("[data-scroll-memory=pane]");
const view = () => document.querySelector("[data-view-key]");
function expectEqual(actual, expected, what) {
  if (actual !== expected) throw new Error(what + ": " + actual + ", expected " + expected);
}
/** The view's place right after a change: still (opacity 1, no transform) or moving. */
const still = () => {
  const style = getComputedStyle(view());
  return style.opacity === "1" && style.transform === "none";
};
try {
  await pause(500);
  root().scrollTop = 3000;
  pane().scrollTop = 700;
  await frames(2);

  // 1. Browser back (or the iOS swipe): no transition, both positions back.
  open("/detail");
  await frames(2);
  expectEqual(root().scrollTop, 0, "a pushed page starts at the top");
  expectEqual(navigationMotion().animate, true, "push animates");
  await pause(400);
  const back = popped();
  history.back();
  await back;
  expectEqual(navigationMotion().animate, false, "browser back animates");
  await frames(2);
  expectEqual(still(), true, "the page shown by browser back is still");
  expectEqual(root().scrollTop, 3000, "root scroll after browser back");
  expectEqual(pane().scrollTop, 700, "pane scroll after browser back");

  // 2. The app's own back (the nav bar's ‹): a back transition, same positions.
  open("/detail");
  await pause(400);
  const appPopped = popped();
  appBack();
  await appPopped;
  const motion = navigationMotion();
  expectEqual(motion.animate && motion.direction, -1, "the app's back animates back");
  await frames(2);
  expectEqual(still(), false, "the page shown by the app's back slides in");
  expectEqual(root().scrollTop, 3000, "root scroll after the app's back");

  // 3. Back to a page whose rows arrive after it renders: the position waits for them.
  open("/detail");
  await pause(400);
  slowList = true;
  const late = popped();
  history.back();
  await late;
  await pause(900);
  expectEqual(root().scrollTop, 3000, "root scroll after late content");

  // 4. Forward (browser): still, at the top of the detail page.
  const forward = popped();
  history.forward();
  await forward;
  expectEqual(navigationMotion().animate, false, "browser forward animates");
  await frames(2);
  expectEqual(root().scrollTop, 0, "detail scroll after forward");
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      ["375,812"],
    );
    expect(results).toEqual(["PASS"]);
  },
  fixtureTimeout(),
);
