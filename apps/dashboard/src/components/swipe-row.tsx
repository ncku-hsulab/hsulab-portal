import { Check, Trash2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const ACTION_WIDTH = 88;
/** A row opened by a swipe closes the one opened before it. */
const OPEN_EVENT = "hsulab:swipe-open";

/**
 * A list row that can be deleted, the iOS way (docs/UI-PATTERNS.md §3):
 * - with a mouse, a quiet trash button after the row's value, shown on hover or focus (it is
 *   always in the tab order) with the tooltip 「刪除」;
 * - on touch, swipe left to reveal 刪除 (tap elsewhere or swipe back to close);
 * - in 編輯 (`selecting`), a check circle on the leading edge and a tap selects the row.
 *
 * `children` is the row itself (a `NavigationRow as="div"`); this draws the `li` around it.
 *
 * The sliding layer owns the row's look, so nothing is drawn in pieces (2026-12-04): its hover
 * and press tint span the whole row; one separator runs from the text (`inset`) to the row's
 * trailing edge; the red 刪除 behind it exists only while a swipe shows it. The row's own tint
 * and hairline are turned off inside it.
 */
export function SwipeRow({
  children,
  name,
  onDelete,
  selecting = false,
  selected = false,
  onSelectedChange,
  inset = 60,
}: {
  children: ReactNode;
  /** What the row is, for the buttons' names (「刪除通知：…」). */
  name: string;
  onDelete: () => void;
  selecting?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
  /** Where the row's text starts (padding, leading icon, gap): the separator starts there. */
  inset?: number;
}) {
  const [swiped, setOffset] = useState(0);
  // 編輯 closes an open row.
  const offset = selecting ? 0 : swiped;
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ x: number; y: number; base: number; horizontal: boolean | null } | null>(
    null,
  );
  const moved = useRef(false);
  const self = useRef<HTMLLIElement>(null);
  const open = offset < 0;

  // Another row opening, a tap outside, or 編輯 closes this one.
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof CustomEvent ? event.detail !== self.current : true) setOffset(0);
    };
    const outside = (event: PointerEvent) => {
      if (!self.current?.contains(event.target as Node)) setOffset(0);
    };
    window.addEventListener(OPEN_EVENT, close);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.removeEventListener(OPEN_EVENT, close);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  const label = `刪除${name}`;
  // In 編輯 the check circle (16 px padding and 24 px) comes before the row's own padding.
  const separatorStart = inset + (selecting ? 40 : 0);
  return (
    <li ref={self} className="group/swipe relative overflow-hidden">
      {/* Behind the row, only while a swipe shows it (so it never peeks out at the edges). */}
      {(open || dragging) && (
        <button
          type="button"
          onClick={() => {
            setOffset(0);
            onDelete();
          }}
          className="absolute inset-y-0 right-0 flex items-center justify-center bg-destructive text-[15px] font-medium text-white"
          style={{ width: ACTION_WIDTH }}
        >
          刪除
        </button>
      )}
      <div
        className={cn(
          "relative flex touch-pan-y items-stretch bg-card",
          // The tint covers the whole row; the row inside draws none of its own.
          "pointer-fine:hover:bg-muted/50 has-[.group:active]:bg-muted/70 has-[.group:focus-visible]:bg-muted/70",
          "[&_.group]:!bg-transparent [&_.group>span]:!border-t-0",
          dragging
            ? "transition-colors"
            : "transition-[transform,background-color] duration-200 motion-reduce:transition-none",
        )}
        style={{ transform: `translateX(${offset}px)` }}
        onPointerDown={(event) => {
          if (event.pointerType !== "touch" || selecting) return;
          start.current = { x: event.clientX, y: event.clientY, base: offset, horizontal: null };
          moved.current = false;
        }}
        onPointerMove={(event) => {
          const from = start.current;
          if (!from) return;
          const dx = event.clientX - from.x;
          const dy = event.clientY - from.y;
          // Decide once whether this is a swipe or a scroll.
          if (from.horizontal === null && Math.hypot(dx, dy) > 8)
            from.horizontal = Math.abs(dx) > Math.abs(dy);
          if (!from.horizontal) return;
          moved.current = true;
          setDragging(true);
          setOffset(Math.max(-ACTION_WIDTH * 1.2, Math.min(0, from.base + dx)));
        }}
        onPointerUp={() => {
          if (!start.current) return;
          start.current = null;
          setDragging(false);
          setOffset((current) => {
            const next = current < -ACTION_WIDTH / 2 ? -ACTION_WIDTH : 0;
            if (next) window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: self.current }));
            return next;
          });
        }}
        onPointerCancel={() => {
          start.current = null;
          setDragging(false);
          setOffset(0);
        }}
        onClickCapture={(event) => {
          // A swipe is not a tap; in 編輯 a tap selects; an open row closes first.
          if (moved.current || open || selecting) {
            event.preventDefault();
            event.stopPropagation();
            moved.current = false;
            if (open) setOffset(0);
            else if (selecting) onSelectedChange?.(!selected);
          }
        }}
      >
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
          <span className="flex shrink-0 items-center pr-2 pointer-coarse:hidden">
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  data-delete
                  aria-label={label}
                  onClick={onDelete}
                  className="grid size-8 place-items-center rounded-full text-muted-foreground opacity-0 transition-[opacity,background-color,color] group-focus-within/swipe:opacity-100 group-hover/swipe:opacity-100 hover:bg-muted hover:text-destructive focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </TooltipTrigger>
              <TooltipContent>刪除</TooltipContent>
            </Tooltip>
          </span>
        )}
      </div>
    </li>
  );
}
