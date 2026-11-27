import type { VirtualItem } from "@tanstack/react-virtual";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { VirtualListHandle } from "@/components/virtual-list";
import { SCROLL_ROOT_ID } from "@/lib/scroll-root";

/** Names this list's history entry; a fresh navigation has none and starts at the top. */
const STAMP = "hsulabList";
type Saved = { top: number; sizes: VirtualItem[] };
/** In memory only: a reload starts at the top, like the cached pages it relies on. */
const saved = new Map<string, Saved>();

const appScrollRoot = () => document.getElementById(SCROLL_ROOT_ID);
const stampOf = (): string | undefined => {
  const state: unknown = window.history.state;
  if (typeof state !== "object" || state === null || !(STAMP in state)) return undefined;
  const value = (state as Record<string, unknown>)[STAMP];
  return typeof value === "string" ? value : undefined;
};

/**
 * Brings the reader back to the same place in a list when Back returns to its history entry
 * (after opening an account, say). `ready` turns true once the cached rows are on screen.
 */
export function useScrollMemory(name: string, ready: boolean, getScrollElement = appScrollRoot) {
  const [stamp] = useState(() => stampOf() ?? crypto.randomUUID());
  const key = `${name}@${stamp}`;
  const [pending, setPending] = useState(() => saved.get(key) ?? null);
  const handle = useRef<VirtualListHandle>(null);
  const top = useRef(0);

  useLayoutEffect(() => {
    if (stampOf() !== stamp)
      window.history.replaceState({ ...window.history.state, [STAMP]: stamp }, "");
  }, [stamp]);

  // Only positions taken while this entry is current: leaving resets the scroll first.
  const track = useEffectEvent(() => {
    const scroller = getScrollElement();
    if (scroller && stampOf() === stamp) top.current = scroller.scrollTop;
  });
  useEffect(() => {
    const scroller = getScrollElement();
    if (!scroller) return;
    track();
    scroller.addEventListener("scroll", track, { passive: true });
    return () => scroller.removeEventListener("scroll", track);
  }, [getScrollElement]);

  // Layout cleanups run before the list's own, while it can still report its row sizes.
  const save = useEffectEvent(() => {
    saved.delete(key);
    saved.set(key, { top: top.current, sizes: handle.current?.sizes() ?? [] });
    while (saved.size > 20) saved.delete(saved.keys().next().value!);
  });
  useLayoutEffect(() => () => save(), []);

  useEffect(() => {
    if (!pending || !ready) return;
    const frame = requestAnimationFrame(() => {
      getScrollElement()?.scrollTo({ top: pending.top, behavior: "instant" });
      setPending(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [pending, ready, getScrollElement]);

  return { handle, initialSizes: pending?.sizes };
}
