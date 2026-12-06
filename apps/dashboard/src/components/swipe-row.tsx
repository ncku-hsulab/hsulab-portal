import { Check, Trash2 } from "lucide-react";
import {
  animate,
  m,
  useDragControls,
  useMotionValue,
  useMotionValueEvent,
  useReducedMotion,
  type PanInfo,
} from "motion/react";
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/** One revealed button's width. */
export const ACTION_WIDTH = 88;
/** A row opened by a swipe closes the one opened before it. */
const OPEN_EVENT = "hsulab:swipe-open";
/** iOS's swipe springs: quick, no bounce on open, a little on the way back. */
const SPRING = { type: "spring", stiffness: 520, damping: 46, mass: 0.9 } as const;

/** Another action revealed beside 刪除 (標為已讀…), left of it. */
export type SwipeAction = { label: string; onAction: () => void; className?: string };

/**
 * Where a swipe settles when the finger lifts (docs/UI-PATTERNS.md §3), as iOS Mail decides:
 * - past `full` of the row (or flung hard past the buttons): 刪除 runs;
 * - past half the buttons, or flung left: the buttons stay open;
 * - else it closes (a fling right always closes).
 */
export function settle({
  offset,
  velocity,
  open,
  full,
}: {
  /** The row's position (negative: moved left). */
  offset: number;
  /** px/s, negative to the left. */
  velocity: number;
  /** The buttons' total width. */
  open: number;
  /** How far a full swipe reaches (px). */
  full: number;
}): "commit" | "open" | "closed" {
  if (-offset >= full || (velocity < -1800 && -offset > open)) return "commit";
  if (velocity > 300) return "closed";
  if (velocity < -300 || -offset > open / 2) return "open";
  return "closed";
}

/**
 * A list row with swipe actions, the iOS way (docs/UI-PATTERNS.md §3):
 * - on touch, the row follows the finger left to show 刪除 (and any other `actions`) under it;
 *   a full swipe deletes, a partial one stays open or closes by distance and speed; the row is
 *   opaque throughout, and the page still scrolls vertically (the axis locks on the first move);
 * - with a mouse or keyboard, a trash button after the row's value, shown on hover or focus,
 *   with the tooltip 「刪除」 (screen readers always have it);
 * - in 編輯 (`selecting`), a check circle on the leading edge and a tap selects the row.
 * Deleting slides the row out and closes the gap, then calls `onDelete` (which offers 復原).
 *
 * `children` is the row itself (a `NavigationRow as="div"`); this draws the `li` around it. The
 * sliding layer owns the row's look (one tint over the whole row, one separator), so nothing
 * is drawn in pieces; the row's own tint and hairline are turned off inside it.
 */
export function SwipeRow({
  children,
  name,
  onDelete,
  actions = [],
  selecting = false,
  selected = false,
  onSelectedChange,
  inset = 60,
}: {
  children: ReactNode;
  /** What the row is, for the buttons' names (「刪除通知：…」). */
  name: string;
  onDelete: () => void;
  actions?: SwipeAction[];
  selecting?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  /** Where the row's text starts (padding, leading icon, gap): the separator starts there. */
  inset?: number;
}) {
  const reduced = useReducedMotion() ?? false;
  const x = useMotionValue(0);
  const drag = useDragControls();
  const self = useRef<HTMLLIElement>(null);
  const moved = useRef(false);
  const [open, setOpen] = useState(false);
  // 編輯 closes an open row.
  if (selecting && open) setOpen(false);
  const [armed, setArmed] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const openWidth = ACTION_WIDTH * (actions.length + 1);
  const fullAt = () => Math.max(openWidth + 40, (self.current?.offsetWidth ?? 375) * 0.6);

  const to = (target: number) =>
    reduced ? x.jump(target) : void animate(x, target, { ...SPRING, velocity: x.getVelocity() });
  function close() {
    setOpen(false);
    to(0);
  }

  // Past the full-swipe point, 刪除 takes the whole width (with a tick where the device has one).
  useMotionValueEvent(x, "change", (value) => {
    const next = -value >= fullAt();
    if (next === armed) return;
    setArmed(next);
    if (next) navigator.vibrate?.(8);
  });

  useEffect(() => {
    if (selecting) x.jump(0);
  }, [selecting, x]);
  // Another row opening, or a tap anywhere else, closes this one.
  const closeNow = useEffectEvent(close);
  useEffect(() => {
    if (!open) return;
    const close = closeNow;
    const others = (event: Event) => {
      if ((event as CustomEvent).detail !== self.current) close();
    };
    const outside = (event: PointerEvent) => {
      if (!self.current?.contains(event.target as Node)) close();
    };
    window.addEventListener(OPEN_EVENT, others);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener(OPEN_EVENT, others);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  /** Slides the row out, closes the gap, then deletes (the list removes the row). */
  async function remove() {
    const row = self.current;
    if (leaving || !row) return;
    setLeaving(true);
    if (!reduced) {
      await animate(x, -row.offsetWidth, { duration: 0.18, ease: [0.32, 0.72, 0, 1] });
      await animate(
        row,
        { height: [row.offsetHeight, 0] },
        { duration: 0.22, ease: [0.32, 0.72, 0, 1] },
      );
    }
    onDelete();
    // A list that keeps the row (a failed delete) gets it back.
    window.setTimeout(() => {
      if (!row.isConnected) return;
      row.style.height = "";
      x.jump(0);
      setOpen(false);
      setLeaving(false);
    }, 400);
  }

  function onDragEnd(_: PointerEvent, info: PanInfo) {
    const where = settle({
      offset: x.get(),
      velocity: info.velocity.x,
      open: openWidth,
      full: fullAt(),
    });
    if (where === "commit") return void remove();
    setOpen(where === "open");
    to(where === "open" ? -openWidth : 0);
    if (where === "open")
      window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: self.current }));
  }

  const label = `刪除${name}`;
  // In 編輯 the check circle (16 px padding and 24 px) comes before the row's own padding.
  const separatorStart = inset + (selecting ? 40 : 0);
  return (
    <li ref={self} className="group/swipe relative overflow-hidden">
      <m.div
        drag={selecting || leaving ? false : "x"}
        dragControls={drag}
        dragListener={false}
        dragDirectionLock
        dragMomentum={false}
        // Free to the left (a full swipe); a rubber band past closed.
        dragConstraints={{ left: -10_000, right: 0 }}
        dragElastic={{ left: 0, right: 0.12 }}
        onDragStart={() => {
          moved.current = true;
        }}
        onDragEnd={onDragEnd}
        style={{ x }}
        onPointerDown={(event) => {
          moved.current = false;
          // Touch only: a mouse selects text and clicks; its delete is the trash button.
          if (event.pointerType === "touch" && !selecting) drag.start(event);
        }}
        onClickCapture={(event) => {
          // A swipe is not a tap; in 編輯 a tap selects; an open row closes first.
          if (moved.current || open || selecting) {
            event.preventDefault();
            event.stopPropagation();
            moved.current = false;
            if (open) close();
            else if (selecting) onSelectedChange?.(!selected);
          }
        }}
        className={cn(
          "relative flex touch-pan-y items-stretch bg-card",
          // Opaque tints over the whole row: the red under it never shows through.
          "pointer-fine:hover:bg-[color-mix(in_oklab,var(--muted)_50%,var(--card))] has-[.group:active]:bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))] has-[.group:focus-visible]:bg-[color-mix(in_oklab,var(--muted)_70%,var(--card))]",
          "[&_.group]:!bg-transparent [&_.group>span]:!border-t-0",
        )}
      >
        {/* The actions ride on the row's trailing edge, so they grow as it moves (transform
            only); the row's clip hides them while closed. */}
        <div aria-hidden={!open} className="absolute inset-y-0 left-full flex w-[200%]">
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              tabIndex={open ? 0 : -1}
              onClick={() => {
                close();
                action.onAction();
              }}
              className={cn(
                "flex shrink-0 items-center justify-center bg-muted-foreground text-[15px] font-medium text-white",
                action.className,
              )}
              style={{ width: ACTION_WIDTH }}
            >
              {action.label}
            </button>
          ))}
          <button
            type="button"
            tabIndex={open ? 0 : -1}
            onClick={() => void remove()}
            className={cn(
              "flex flex-1 items-center bg-destructive text-[15px] font-medium text-white transition-transform duration-200 ease-out motion-reduce:transition-none",
            )}
            // A full swipe: 刪除 covers the other actions.
            style={{
              transform: armed ? `translateX(-${ACTION_WIDTH * actions.length}px)` : undefined,
            }}
          >
            <m.span
              className="block text-center"
              style={{ width: ACTION_WIDTH }}
              animate={armed && !reduced ? { scale: [1, 1.12, 1] } : { scale: 1 }}
              transition={{ duration: 0.22 }}
            >
              刪除
            </m.span>
          </button>
        </div>
        {/* One hairline, from the text to the trailing edge (not on the first row). */}
        <span
          aria-hidden
          className="pointer-events-none absolute top-0 right-0 hidden h-px bg-border/80 [li+li_&]:block"
          style={{ left: separatorStart }}
        />
        {selecting && (
          <span className="flex shrink-0 items-center pl-4">
            <label
              className={cn(
                "grid size-6 cursor-pointer place-items-center rounded-full border-2 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-muted-foreground/40",
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={selected}
                aria-label={`選取${name}`}
                onChange={(event) => onSelectedChange?.(event.target.checked)}
              />
              {selected && <Check className="size-3.5" strokeWidth={3} aria-hidden />}
            </label>
          </span>
        )}
        <div className="min-w-0 flex-1">{children}</div>
        {!selecting && (
          // Touch screens keep it for screen readers and keyboards (shown when focused).
          <span className="flex shrink-0 items-center pr-2 pointer-coarse:not-focus-within:sr-only">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-delete
                  aria-label={label}
                  onClick={() => void remove()}
                  className="grid size-8 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color,color] group-focus-within/swipe:opacity-100 group-hover/swipe:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>刪除</TooltipContent>
            </Tooltip>
          </span>
        )}
      </m.div>
    </li>
  );
}
