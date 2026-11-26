import { driver, type DriveStep } from "driver.js";
import "driver.js/dist/driver.css";
import "./tour.css";
import { atPath, dismissBetween, seek, type PlannedStep } from "./tour-plan";

const selector = (name: string) => `[data-tour~="${CSS.escape(name)}"]`;

function shown(element: HTMLElement) {
  if (!element.isConnected || element.closest("[hidden],[inert]")) return false;
  const box = element.getBoundingClientRect();
  if (box.width === 0 && box.height === 0) return false;
  return getComputedStyle(element).visibility !== "hidden";
}

/** The first anchor on screen; the sidebar and the phone tab bar can share a name. */
export function findAnchor(names: readonly string[]): HTMLElement | null {
  for (const name of names)
    for (const element of document.querySelectorAll<HTMLElement>(selector(name)))
      if (shown(element)) return element;
  return null;
}

/** Waits for a page or panel to put the anchor on screen; null after `timeout` ms. */
function waitForAnchor(names: readonly string[], timeout: number, stopped: () => boolean) {
  return new Promise<HTMLElement | null>((resolve) => {
    const started = performance.now();
    const check = () => {
      const found = findAnchor(names);
      if (found || stopped() || performance.now() - started > timeout) return resolve(found);
      window.setTimeout(check, 60);
    };
    check();
  });
}

const click = (name: string) => findAnchor([name])?.click();

export type TourOutcome = "completed" | "closed";

/**
 * Runs a planned tour with Driver.js: opens each step's page or panel first, waits for its
 * anchor, skips steps whose anchor never shows, and returns focus when it ends.
 */
export function startTour(
  plan: PlannedStep[],
  {
    navigate,
    reducedMotion,
    onEnd,
  }: {
    navigate: (path: string) => void;
    reducedMotion: boolean;
    onEnd: (outcome: TourOutcome) => void;
  },
): { stop: () => void } {
  const returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const elements: (HTMLElement | undefined)[] = [];
  let active = -1;
  let busy = false;
  let ended = false;
  let completed = false;
  const timers: number[] = [];

  const steps: DriveStep[] = plan.map((step, index) => ({
    element: step.anchors.length ? () => elements[index]! : undefined,
    popover: {
      title: step.title,
      description: step.html,
      side: step.side,
      align: step.align,
      // The closing note stands alone; elsewhere, the topic and the place within it.
      progressText: step.count > 1 ? `${step.topicLabel} · ${step.position}／${step.count}` : " ",
    },
  }));

  const tour = driver({
    steps,
    animate: !reducedMotion,
    smoothScroll: !reducedMotion,
    allowKeyboardControl: true,
    overlayClickBehavior: "none",
    overlayColor: "rgb(25 28 24)",
    overlayOpacity: 0.42,
    stagePadding: 6,
    stageRadius: 14,
    popoverOffset: 12,
    popoverClass: "hsulab-tour",
    showProgress: true,
    nextBtnText: "下一步",
    prevBtnText: "上一步",
    doneBtnText: "完成",
    closeBtnLabel: "結束導覽",
    // A modal panel hides everything outside it from assistive technology when it opens;
    // the tour's note explains that panel, so it stays readable.
    onPopoverRender: (popover) => popover.wrapper.removeAttribute("aria-hidden"),
    onNextClick: () => void go(active + 1, 1),
    onPrevClick: () => void go(active - 1, -1),
    onDestroyed: () => {
      ended = true;
      timers.forEach((timer) => window.clearTimeout(timer));
      const last = plan[active];
      const dismiss = dismissBetween(last, undefined);
      if (dismiss) click(dismiss);
      if (last?.exitTo && last.path && atPath(last.path, window.location)) navigate(last.exitTo);
      // Back where the person was, or to the tour's own entry when that control is gone;
      // after the page change above has placed its own focus.
      window.setTimeout(() =>
        (returnFocus?.isConnected ? returnFocus : findAnchor(["tour-entry"]))?.focus({
          preventScroll: true,
        }),
      );
      onEnd(completed ? "completed" : "closed");
    },
  });

  /** Page transitions slide content in; place the highlight again once they settle. */
  function settle() {
    for (const delay of reducedMotion ? [60] : [320, 760])
      timers.push(window.setTimeout(() => tour.isActive() && tour.refresh(), delay));
  }

  async function go(target: number, direction: 1 | -1) {
    if (busy || ended) return;
    busy = true;
    try {
      const from = plan[active];
      const index = await seek(target, direction, plan.length, async (candidate) => {
        if (ended) return false;
        const step = plan[candidate]!;
        const dismiss = dismissBetween(from, step);
        if (dismiss) click(dismiss);
        let moved = false;
        if (step.path && !atPath(step.path, window.location)) {
          navigate(step.path);
          moved = true;
        }
        if (step.anchors.length === 0) return true;
        let found = await waitForAnchor(step.anchors, moved ? 4000 : 400, () => ended);
        // Open the tab or panel that holds it: each control in turn, until the anchor shows.
        for (const name of step.reveal ? [step.reveal.click].flat() : []) {
          if (found || ended) break;
          if (!(await waitForAnchor([name], 1500, () => ended))) continue;
          click(name);
          found = await waitForAnchor(step.anchors, 1500, () => ended);
        }
        elements[candidate] = found ?? undefined;
        // A sidebar entry: explain beside it instead of covering the entries below.
        const popover = steps[candidate]?.popover;
        if (found && popover && !step.side)
          popover.side = found.closest("aside") ? "right" : undefined;
        return found !== null;
      });
      if (ended) return;
      if (index === null) {
        // Nothing could be shown at all: end quietly.
        if (!tour.isActive()) {
          ended = true;
          onEnd("closed");
        } else if (direction === 1) {
          // Past the last step: finished. Before the first, stay where we are.
          completed = true;
          tour.destroy();
        }
        return;
      }
      active = index;
      if (tour.isActive()) tour.moveTo(index);
      else tour.drive(index);
      settle();
    } finally {
      busy = false;
    }
  }

  void go(0, 1);
  return {
    stop: () => {
      if (tour.isActive()) tour.destroy();
      else if (!ended) {
        ended = true;
        onEnd("closed");
      }
    },
  };
}
