import { useSyncExternalStore } from "react";
import type { Crumb } from "./breadcrumbs";

/**
 * What the current page tells the shell's nav bar (docs/UI-PATTERNS.md §2): its parent, for the
 * back link on phones, and its title, which the bar shows once the large title has scrolled
 * away. One page header publishes at a time; a token keeps a page that is leaving from clearing
 * what the next one already set.
 */
export type NavBarState = { back?: Crumb; title?: string; collapsed: boolean };

let state: NavBarState = { collapsed: false };
let owner = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

/** Claims the bar for one page header; returns its token. */
export function claimNavBar(back: Crumb | undefined, title: string | undefined): number {
  owner += 1;
  state = { back, title, collapsed: false };
  emit();
  return owner;
}

export function setNavBarCollapsed(token: number, collapsed: boolean) {
  if (token !== owner || state.collapsed === collapsed) return;
  state = { ...state, collapsed };
  emit();
}

export function releaseNavBar(token: number) {
  if (token !== owner) return;
  state = { collapsed: false };
  emit();
}

export function useNavBarState(): NavBarState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}
