import type { Terminal } from "@xterm/xterm";
import { useEffect, useState, type RefObject } from "react";

/**
 * Selecting on a touch screen, which xterm.js does not do: hold on a word to select it, keep
 * holding and drag to extend, let go to get 複製. A tap elsewhere clears it. Scrolling still
 * works: moving before the hold completes is a scroll, not a selection.
 */

/** How long a still finger holds before it selects (touch-gestures.ts reads the same rule). */
export const HOLD_MS = 450;
const SLOP_PX = 8;

export type CopyPrompt = { x: number; y: number };

type Cell = { col: number; row: number };

function cellAt(terminal: Terminal, screen: Element, x: number, y: number): Cell {
  const rect = screen.getBoundingClientRect();
  const col = Math.floor(((x - rect.left) / rect.width) * terminal.cols);
  const row = Math.floor(((y - rect.top) / rect.height) * terminal.rows);
  return {
    col: Math.min(terminal.cols - 1, Math.max(0, col)),
    row: Math.min(terminal.rows - 1, Math.max(0, row)) + terminal.buffer.active.viewportY,
  };
}

/** The word (a run of non-blank characters) around a cell, as [start, length]. */
export function wordAt(text: string, col: number): [number, number] {
  const blank = (index: number) => index < 0 || index >= text.length || /\s/.test(text[index]!);
  if (blank(col)) return [col, 1];
  let start = col;
  let end = col;
  while (!blank(start - 1)) start--;
  while (!blank(end + 1)) end++;
  return [start, end - start + 1];
}

export function useTouchSelection(
  container: RefObject<HTMLDivElement | null>,
  terminal: Terminal | null,
): { prompt: CopyPrompt | null; dismiss: () => void } {
  const [prompt, setPrompt] = useState<CopyPrompt | null>(null);

  useEffect(() => {
    const element = container.current;
    if (!element || !terminal) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let start: { x: number; y: number; id: number } | null = null;
    let anchor: Cell | null = null;
    let selecting = false;
    // Fingers down now: a second finger is a two-finger gesture (touch-gestures.ts), never a hold.
    const fingers = new Set<number>();

    const screen = () => element.querySelector(".xterm-screen") ?? element;
    const extend = (x: number, y: number) => {
      if (!anchor) return;
      const cell = cellAt(terminal, screen(), x, y);
      const [from, to] =
        cell.row < anchor.row || (cell.row === anchor.row && cell.col < anchor.col)
          ? [cell, anchor]
          : [anchor, cell];
      terminal.select(
        from.col,
        from.row,
        (to.row - from.row) * terminal.cols + to.col - from.col + 1,
      );
    };

    const down = (event: PointerEvent) => {
      if (event.pointerType !== "touch") return;
      fingers.add(event.pointerId);
      if (fingers.size > 1) {
        clearTimeout(timer);
        start = null;
        return;
      }
      if ((event.target as Element | null)?.closest("[data-copy-prompt]")) return;
      setPrompt(null);
      if (terminal.hasSelection()) terminal.clearSelection();
      start = { x: event.clientX, y: event.clientY, id: event.pointerId };
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (!start) return;
        selecting = true;
        const cell = cellAt(terminal, screen(), start.x, start.y);
        const text = terminal.buffer.active.getLine(cell.row)?.translateToString(false) ?? "";
        const [col, length] = wordAt(text, cell.col);
        anchor = { col, row: cell.row };
        terminal.select(col, cell.row, length);
        navigator.vibrate?.(8);
      }, HOLD_MS);
    };
    const move = (event: PointerEvent) => {
      if (!start || event.pointerId !== start.id) return;
      if (selecting) extend(event.clientX, event.clientY);
      else if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > SLOP_PX) {
        clearTimeout(timer);
        start = null;
      }
    };
    const up = (event: PointerEvent) => {
      fingers.delete(event.pointerId);
      if (!start || event.pointerId !== start.id) return;
      clearTimeout(timer);
      if (selecting && terminal.hasSelection()) {
        const rect = element.getBoundingClientRect();
        setPrompt({ x: event.clientX - rect.left, y: Math.max(8, event.clientY - rect.top - 64) });
      }
      selecting = false;
      start = null;
      anchor = null;
    };
    // While selecting, the finger extends the selection instead of scrolling.
    const touchMove = (event: TouchEvent) => {
      if (selecting) event.preventDefault();
    };
    const menu = (event: Event) => {
      if (selecting || start) event.preventDefault();
    };

    element.addEventListener("pointerdown", down, true);
    element.addEventListener("pointermove", move, true);
    element.addEventListener("pointerup", up, true);
    element.addEventListener("pointercancel", up, true);
    element.addEventListener("touchmove", touchMove, { passive: false, capture: true });
    element.addEventListener("contextmenu", menu, true);
    return () => {
      clearTimeout(timer);
      element.removeEventListener("pointerdown", down, true);
      element.removeEventListener("pointermove", move, true);
      element.removeEventListener("pointerup", up, true);
      element.removeEventListener("pointercancel", up, true);
      element.removeEventListener("touchmove", touchMove, true);
      element.removeEventListener("contextmenu", menu, true);
    };
  }, [container, terminal]);

  return {
    prompt,
    dismiss: () => {
      setPrompt(null);
      terminal?.clearSelection();
    },
  };
}
