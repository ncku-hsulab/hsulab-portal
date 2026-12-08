import type { Terminal } from "@xterm/xterm";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { HOLD_MS } from "./touch-select";

/**
 * Gestures on a touch screen (touch screens only; the mouse keeps its own behaviour):
 *   - one finger, swipe: arrow keys, one per SWIPE_PX moved in the dominant direction;
 *   - one finger, double tap: Tab;
 *   - two fingers, drag up or down: scroll the scrollback;
 *   - two fingers, pinch: font size, one step per 12 % of spread.
 * A still hold (HOLD_MS) belongs to touch-select (selection), so it never sends arrows. A tap
 * is a touch that stays inside TAP_SLOP_PX and lifts before TAP_MAX_MS.
 *
 * `GestureTracker` is the pure part (tested without a DOM); the hook connects it to pointer
 * events and the terminal.
 */

export const SWIPE_PX = 28;
export const TAP_SLOP_PX = 10;
export const TAP_MAX_MS = 300;
export const DOUBLE_TAP_MS = 300;
export const DOUBLE_TAP_PX = 28;
export const PINCH_RATIO = 0.12;
export { HOLD_MS };

export type ArrowKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight";

export type Gesture =
  | { kind: "arrow"; key: ArrowKey; x: number; y: number }
  | { kind: "tab"; x: number; y: number }
  | { kind: "scroll"; lines: number }
  | { kind: "zoom"; step: 1 | -1; x: number; y: number };

type Point = { x: number; y: number };
type Touch = {
  /** Where this touch began, and when. */
  start: Point & { t: number };
  /** Where the finger is now. */
  current: Point;
  /** The point the next arrow is measured from. */
  anchor: Point;
  moved: boolean;
  /** Held still past HOLD_MS before moving: a selection, never arrows. */
  hold: boolean;
};

export class GestureTracker {
  private touches = new Map<number, Touch>();
  private multi = false;
  private lastTap: (Point & { t: number }) | null = null;
  private pinchBase = 0;
  private lastCentre: Point | null = null;
  private scrollPx = 0;

  constructor(private cellHeight: () => number) {}

  down(id: number, x: number, y: number, t: number): void {
    this.touches.set(id, {
      start: { x, y, t },
      current: { x, y },
      anchor: { x, y },
      moved: false,
      hold: false,
    });
    if (this.touches.size === 2) {
      this.multi = true;
      this.lastTap = null;
      const [a, b] = this.points();
      this.pinchBase = distance(a!, b!);
      this.lastCentre = centre(a!, b!);
      this.scrollPx = 0;
    }
  }

  /** Gestures emitted by this move. */
  move(id: number, x: number, y: number, t: number): Gesture[] {
    const touch = this.touches.get(id);
    if (!touch) return [];
    touch.current = { x, y };
    if (this.touches.size === 2) return this.twoFingers();
    if (this.multi) return [];
    const dx = x - touch.anchor.x;
    const dy = y - touch.anchor.y;
    if (!touch.moved) {
      if (Math.hypot(x - touch.start.x, y - touch.start.y) <= TAP_SLOP_PX) return [];
      touch.moved = true;
      // Still for the whole hold before it moved: selecting text, which touch-select owns.
      touch.hold = t - touch.start.t >= HOLD_MS;
    }
    if (touch.hold) return [];
    const gap = Math.hypot(x - touch.anchor.x, y - touch.anchor.y);
    if (gap < SWIPE_PX) return [];
    touch.anchor = { x, y };
    const key: ArrowKey =
      Math.abs(dx) > Math.abs(dy)
        ? dx < 0
          ? "ArrowLeft"
          : "ArrowRight"
        : dy < 0
          ? "ArrowUp"
          : "ArrowDown";
    return [{ kind: "arrow", key, x, y }];
  }

  up(id: number, x: number, y: number, t: number): Gesture[] {
    const touch = this.touches.get(id);
    this.touches.delete(id);
    if (this.touches.size === 0) {
      this.multi = false;
      this.lastCentre = null;
    }
    if (!touch || this.multi || touch.moved || touch.hold) return [];
    if (t - touch.start.t > TAP_MAX_MS) return [];
    const last = this.lastTap;
    if (last && t - last.t <= DOUBLE_TAP_MS && distance({ x, y }, last) <= DOUBLE_TAP_PX) {
      this.lastTap = null;
      return [{ kind: "tab", x, y }];
    }
    this.lastTap = { x, y, t };
    return [];
  }

  /** A touch was cancelled by the system: it counts as nothing. */
  cancel(id: number): void {
    this.touches.delete(id);
    if (this.touches.size === 0) {
      this.multi = false;
      this.lastCentre = null;
    }
    this.lastTap = null;
  }

  private points(): Point[] {
    return [...this.touches.values()].map((touch) => touch.current);
  }

  private twoFingers(): Gesture[] {
    const [a, b] = this.points();
    if (!a || !b || !this.lastCentre) return [];
    const out: Gesture[] = [];
    const spread = distance(a, b);
    const here = centre(a, b);
    if (this.pinchBase > 0 && spread > 0) {
      const ratio = spread / this.pinchBase;
      if (ratio >= 1 + PINCH_RATIO || ratio <= 1 - PINCH_RATIO) {
        out.push({ kind: "zoom", step: ratio > 1 ? 1 : -1, x: here.x, y: here.y });
        this.pinchBase = spread;
      }
    }
    this.scrollPx += here.y - this.lastCentre.y;
    this.lastCentre = here;
    const cell = Math.max(1, this.cellHeight());
    const lines = Math.trunc(-this.scrollPx / cell);
    if (lines !== 0) {
      out.push({ kind: "scroll", lines });
      this.scrollPx += lines * cell;
    }
    return out;
  }
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function centre(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export type GestureHint = { id: number; x: number; y: number; label: ReactNode };

/** The actions a gesture can trigger; the screen supplies them (keys go through its modifiers). */
export type GestureActions = {
  key: (key: ArrowKey | "Tab") => void;
  zoom: (step: 1 | -1) => void;
};

/**
 * Connects the tracker to a terminal's pointer events. Attached in the capture phase like
 * touch-select; `touch-action: none` on the host (styles.css) keeps the browser from scrolling
 * or zooming under the gestures. Returns the last hint to show near the touch.
 */
export function useTouchGestures(
  container: RefObject<HTMLDivElement | null>,
  terminal: Terminal | null,
  actions: GestureActions,
  enabled: boolean,
): GestureHint | null {
  const [hint, setHint] = useState<GestureHint | null>(null);
  const latest = useRef(actions);
  useEffect(() => {
    latest.current = actions;
  });

  useEffect(() => {
    const element = container.current;
    if (!element || !terminal || !enabled) return;
    const cellHeight = () => {
      const screen = element.querySelector<HTMLElement>(".xterm-screen");
      return screen && terminal.rows > 0 ? screen.clientHeight / terminal.rows : 16;
    };
    const tracker = new GestureTracker(cellHeight);
    let counter = 0;

    const local = (event: PointerEvent) => {
      const rect = element.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const show = (gesture: Gesture) => {
      if (gesture.kind === "scroll") return;
      const label: ReactNode =
        gesture.kind === "arrow"
          ? ARROW_GLYPH[gesture.key]
          : gesture.kind === "tab"
            ? "Tab"
            : gesture.step > 0
              ? "A＋"
              : "A−";
      counter += 1;
      setHint({ id: counter, x: gesture.x, y: gesture.y, label });
    };
    const run = (gestures: Gesture[]) => {
      for (const gesture of gestures) {
        if (gesture.kind === "arrow") latest.current.key(gesture.key);
        else if (gesture.kind === "tab") latest.current.key("Tab");
        else if (gesture.kind === "zoom") latest.current.zoom(gesture.step);
        else terminal.scrollLines(gesture.lines);
        show(gesture);
      }
    };
    const down = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      const { x, y } = local(event);
      tracker.down(event.pointerId, x, y, event.timeStamp);
    };
    const move = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      const { x, y } = local(event);
      run(tracker.move(event.pointerId, x, y, event.timeStamp));
    };
    const up = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      const { x, y } = local(event);
      run(tracker.up(event.pointerId, x, y, event.timeStamp));
    };
    const cancel = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      tracker.cancel(event.pointerId);
    };

    element.addEventListener("pointerdown", down, true);
    element.addEventListener("pointermove", move, true);
    element.addEventListener("pointerup", up, true);
    element.addEventListener("pointercancel", cancel, true);
    return () => {
      element.removeEventListener("pointerdown", down, true);
      element.removeEventListener("pointermove", move, true);
      element.removeEventListener("pointerup", up, true);
      element.removeEventListener("pointercancel", cancel, true);
    };
  }, [container, terminal, enabled]);

  return hint;
}

const ARROW_GLYPH: Record<ArrowKey, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

/**
 * The hint near a gesture: a small pill that fades in and out, so the person sees what their
 * touch did. Reduced motion keeps the fade and drops the scale.
 */
export function GestureHintLayer({ hint }: { hint: GestureHint | null }) {
  const reduced = useReducedMotion();
  if (!hint) return null;
  return (
    <m.div
      key={hint.id}
      aria-hidden
      className="pointer-events-none absolute z-10 grid h-8 min-w-8 place-items-center rounded-full bg-foreground/80 px-2.5 text-[15px] font-medium text-background"
      style={{ left: hint.x, top: hint.y, translate: "-50% -50%" }}
      initial={{ opacity: 0, scale: reduced ? 1 : 0.85 }}
      animate={{ opacity: [0, 1, 0], scale: reduced ? 1 : [0.85, 1, 1] }}
      transition={{ duration: 0.55, times: [0, 0.25, 1], ease: "easeOut" }}
    >
      {hint.label}
    </m.div>
  );
}
