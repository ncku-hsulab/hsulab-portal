import { driver, type DriveStep, type PopoverDOM, type Side } from "driver.js";
import "driver.js/dist/driver.css";
import "./tour.css";
import { atPath, dismissBetween, nextLabel, seek, type PlannedStep } from "./tour-plan";

const selector = (name: string) => `[data-tour~="${CSS.escape(name)}"]`;
const RUNNING = "data-tour-running";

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

/** Sheets slide and pages fade in: highlight once the anchor has stopped moving. */
function settled(element: HTMLElement, limit: number) {
  return new Promise<void>((resolve) => {
    const started = performance.now();
    let last = "";
    let still = 0;
    const frame = () => {
      const box = element.getBoundingClientRect();
      const now = `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}`;
      still = now === last ? still + 1 : 0;
      last = now;
      if (still >= 3 || performance.now() - started > limit) return resolve();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    // Hidden tabs pause animation frames; never wait longer than the limit.
    window.setTimeout(resolve, limit + 50);
  });
}

const click = (name: string) => findAnchor([name])?.click();

/** Undoes what a step opened; a menu already folded is not opened again by its toggle. */
function dismissControl(name: string) {
  const control = findAnchor([name]);
  if (control && control.getAttribute("aria-expanded") !== "false") control.click();
}

/** The phone's bottom inset (home indicator), measured once from the CSS environment. */
function safeBottom() {
  const probe = document.createElement("div");
  probe.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;padding-bottom:env(safe-area-inset-bottom)";
  document.body.append(probe);
  const inset = parseFloat(getComputedStyle(probe).paddingBottom) || 0;
  probe.remove();
  return inset;
}

const closeIcon =
  '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

/** The topic, the place within it and a slim bar, above the title. */
function decorate(popover: PopoverDOM, step: PlannedStep) {
  const meta = document.createElement("div");
  meta.className = "tour-meta";
  const topic = document.createElement("span");
  topic.className = "tour-topic";
  topic.textContent = step.topicLabel;
  meta.append(topic);
  if (step.count > 1) {
    const count = document.createElement("span");
    count.className = "tour-count";
    count.textContent = `${step.position} / ${step.count}`;
    count.setAttribute("aria-label", `第 ${step.position} 步，共 ${step.count} 步`);
    const bar = document.createElement("span");
    bar.className = "tour-bar";
    bar.setAttribute("aria-hidden", "true");
    bar.style.setProperty("--tour-progress", String(step.position / step.count));
    meta.append(count, bar);
  }
  popover.wrapper.prepend(meta);
  // A modal panel hides everything outside it from assistive technology; the note explains
  // that panel, so it stays readable. It takes focus itself (see below), so it is a dialog.
  popover.wrapper.removeAttribute("aria-hidden");
  popover.wrapper.setAttribute("role", "dialog");
  popover.wrapper.setAttribute("aria-labelledby", "driver-popover-title");
  popover.wrapper.tabIndex = -1;
  popover.closeButton.innerHTML = closeIcon;
}

export type TourOutcome = "completed" | "closed";

/**
 * Runs a planned tour with Driver.js: opens each step's page or panel first, waits for its
 * anchor to settle, skips steps whose anchor never shows, keeps the note clear of the
 * phone's home indicator and keyboard, and returns focus when it ends.
 */
export function startTour(
  plan: PlannedStep[],
  {
    navigate,
    reducedMotion,
    phone,
    start = 0,
    onStep,
    onEnd,
  }: {
    navigate: (path: string) => void;
    reducedMotion: boolean;
    /** Phone layout: the note spans the screen and sits above or below the anchor. */
    phone: boolean;
    /** Index to begin at, e.g. where a full tour stopped last time. */
    start?: number;
    onStep?: (index: number) => void;
    onEnd: (outcome: TourOutcome, reached: number) => void;
  },
): { stop: () => void } {
  // The control that started it; the offer card's button is gone by now, leaving the body.
  const returnFocus =
    document.activeElement instanceof HTMLElement && document.activeElement !== document.body
      ? document.activeElement
      : null;
  /** What each step lights up (its anchor, or the frame around it) and the anchor itself. */
  const elements: (HTMLElement | undefined)[] = [];
  const targets: (HTMLElement | undefined)[] = [];
  let active = -1;
  let busy = false;
  let ended = false;
  let completed = false;
  let untap: (() => void) | null = null;
  let unmark: (() => void) | null = null;
  let onButton = false;
  const timers: number[] = [];
  const inset = phone ? safeBottom() : 0;
  document.documentElement.setAttribute(RUNNING, "");

  const steps: DriveStep[] = plan.map((step, index) => ({
    element: step.anchors.length ? () => elements[index]! : undefined,
    popover: {
      title: step.title,
      description: step.html,
      side: step.side,
      align: step.align,
      showButtons: index === 0 ? ["next", "close"] : ["next", "previous", "close"],
      nextBtnText: nextLabel(plan, index),
      doneBtnText: "完成",
      onPopoverRender: (popover) => {
        decorate(popover, step);
        // The note itself takes focus, so it is read out and Tab reaches its buttons, with no
        // ring until a key moves focus onto a button.
        requestAnimationFrame(() =>
          (onButton ? popover.nextButton : popover.wrapper).focus({ preventScroll: true }),
        );
      },
    },
  }));

  /** On phones: full width, and never under the home indicator, the keyboard or the top. */
  function place(popover: PopoverDOM) {
    if (!phone) return;
    const box = popover.wrapper.getBoundingClientRect();
    const view = window.visualViewport;
    const top = (view?.offsetTop ?? 0) + 12;
    const bottom = (view ? view.offsetTop + view.height : window.innerHeight) - inset - 12;
    let y = box.top;
    if (box.bottom > bottom) y = bottom - box.height;
    if (y < top) y = top;
    Object.assign(popover.wrapper.style, {
      left: "12px",
      right: "auto",
      bottom: "auto",
      top: `${Math.round(y)}px`,
    });
  }

  const tour = driver({
    steps,
    animate: !reducedMotion,
    duration: 280,
    smoothScroll: !reducedMotion,
    allowKeyboardControl: true,
    // The note itself takes focus (below), not its 下一步 button: no ring until a key moves it.
    focus: "none",
    overlayClickBehavior: "none",
    overlayColor: "rgb(25 28 24)",
    overlayOpacity: 0.46,
    stagePadding: 6,
    stageRadius: 14,
    popoverOffset: 14,
    popoverClass: "hsulab-tour",
    showProgress: false,
    prevBtnText: "上一步",
    closeBtnLabel: "結束導覽",
    onPopoverPositioned: place,
    onNextClick: () => {
      const step = plan[active];
      const element = targets[active];
      // Tapping the control itself moves on through the listener below.
      if (step?.tap && element?.isConnected) element.click();
      else void go(active + 1, 1);
    },
    onPrevClick: () => void go(active - 1, -1),
    onDestroyed: () => {
      ended = true;
      untap?.();
      unmark?.();
      timers.forEach((timer) => window.clearTimeout(timer));
      window.visualViewport?.removeEventListener("resize", refresh);
      window.removeEventListener("keydown", escape, true);
      document.documentElement.removeAttribute(RUNNING);
      const last = plan[active];
      const dismiss = dismissBetween(last, undefined);
      if (dismiss) dismissControl(dismiss);
      if (last?.exitTo && last.path && atPath(last.path, window.location)) navigate(last.exitTo);
      // Back where the person was, or to the tour's own entry when that control is gone;
      // after the page change above has placed its own focus.
      window.setTimeout(() =>
        (returnFocus?.isConnected ? returnFocus : findAnchor(["tour-entry"]))?.focus({
          preventScroll: true,
        }),
      );
      onEnd(completed ? "completed" : "closed", Math.max(active, 0));
    },
  });

  function refresh() {
    if (tour.isActive()) tour.refresh();
  }
  // The on-screen keyboard shrinks the visual viewport; keep the note above it.
  window.visualViewport?.addEventListener("resize", refresh);
  // An open panel handles Escape first and marks it handled, which Driver.js then ignores;
  // Escape always ends the tour (the panel closes with it).
  function escape(event: KeyboardEvent) {
    if (event.key === "Escape" && tour.isActive()) tour.destroy();
  }
  window.addEventListener("keydown", escape, true);

  /** Late layout shifts (images, lists) after a page change: place the highlight again. */
  function settle() {
    for (const delay of reducedMotion ? [80] : [360, 900])
      timers.push(window.setTimeout(refresh, delay));
  }

  /** On phones, explain above an anchor in the lower half and below one in the upper half. */
  function sideFor(step: PlannedStep, found: HTMLElement): Side | undefined {
    if (step.side) return step.side;
    if (!phone && found.closest("aside")) return "right";
    const box = found.getBoundingClientRect();
    const middle = box.top + box.height / 2;
    if (phone || box.bottom > window.innerHeight * 0.7)
      return middle > window.innerHeight / 2 ? "top" : "bottom";
    return undefined;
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
        if (dismiss) dismissControl(dismiss);
        let moved = false;
        if (step.path && !atPath(step.path, window.location)) {
          navigate(step.path);
          moved = true;
        }
        if (step.anchors.length === 0) return true;
        // A tapped tab or link may have just started loading the next page.
        const patience = moved || from?.tap ? 4000 : 400;
        let found = await waitForAnchor(step.anchors, patience, () => ended);
        // Open the tab or panel that holds it: each control in turn, until the anchor shows.
        for (const name of step.reveal ? [step.reveal.click].flat() : []) {
          if (found || ended) break;
          if (!(await waitForAnchor([name], 1500, () => ended))) continue;
          click(name);
          found = await waitForAnchor(step.anchors, 1500, () => ended);
        }
        if (found) await settled(found, reducedMotion ? 120 : 700);
        const lit = (found && step.frame && findAnchor([step.frame])) || found;
        targets[candidate] = found ?? undefined;
        elements[candidate] = lit ?? undefined;
        const popover = steps[candidate]?.popover;
        if (lit && popover) {
          popover.side = sideFor(step, lit);
          popover.align = step.align ?? (phone ? "center" : undefined);
        }
        return found !== null;
      });
      if (ended) return;
      if (index === null) {
        // Nothing could be shown at all: end quietly.
        if (!tour.isActive()) {
          ended = true;
          document.documentElement.removeAttribute(RUNNING);
          onEnd("closed", 0);
        } else if (direction === 1) {
          // Past the last step: finished. Before the first, stay where we are.
          completed = true;
          tour.destroy();
        }
        return;
      }
      active = index;
      untap?.();
      untap = null;
      unmark?.();
      unmark = null;
      const element = targets[index];
      if (element && elements[index] !== element) {
        // Inside a lit frame, a ring says which entry the note means.
        element.classList.add("tour-target");
        unmark = () => element.classList.remove("tour-target");
      }
      if (plan[index]?.tap && element) {
        // The person may tap the highlighted control themselves; move on once it has acted.
        const onTap = () => window.setTimeout(() => void go(index + 1, 1));
        element.addEventListener("click", onTap, { once: true });
        untap = () => element.removeEventListener("click", onTap);
      }
      // Someone tabbing through the buttons stays on 下一步 when the next note renders.
      onButton = Boolean(document.activeElement?.closest(".driver-popover-navigation-btns"));
      if (tour.isActive()) tour.moveTo(index);
      else tour.drive(index);
      onStep?.(index);
      settle();
    } finally {
      busy = false;
    }
  }

  void go(Math.min(Math.max(start, 0), Math.max(plan.length - 1, 0)), 1);
  return {
    stop: () => {
      if (tour.isActive()) tour.destroy();
      else if (!ended) {
        ended = true;
        document.documentElement.removeAttribute(RUNNING);
        onEnd("closed", Math.max(active, 0));
      }
    },
  };
}
