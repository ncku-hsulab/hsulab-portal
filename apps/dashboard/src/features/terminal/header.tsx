import { ChevronLeft, Ellipsis, X } from "lucide-react";
import type { ReactNode } from "react";
import { animate } from "motion";
import { m, useReducedMotion } from "motion/react";
import { useCallback } from "react";
import { NavIconButton } from "@ncku-hsulab/ui/nav-actions";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@ncku-hsulab/ui/dropdown-menu";
import type { TerminalState } from "./session";

/**
 * The terminal's compact bar: back (or close, in a pop-out), `帳號@機器`, the connection dot and
 * ⋯. It takes the app's chrome (background, ink, hairline) like every other page; only the terminal
 * surface below it is dark. It never scrolls; the terminal fills the rest. The dot is the quiet form of the state
 * (DESIGN.md §6): grey while all is well, amber when slow, a short word once disconnected.
 */

/** A round trip above this reads as slow (amber dot). */
export const SLOW_MS = 250;

export function TerminalHeader({
  title,
  popup,
  backLabel,
  onBack,
  state,
  menu,
  onMenuClosed,
}: {
  title: ReactNode;
  popup: boolean;
  backLabel: string;
  onBack: () => void;
  state: TerminalState | null;
  menu?: ReactNode;
  /** Where focus goes when the menu closes without opening something (the terminal). */
  onMenuClosed?: (event: Event) => void;
}) {
  const menuOpen = useMenuOpen();
  return (
    <header className="relative z-20 flex h-[calc(44px+env(safe-area-inset-top))] shrink-0 items-center gap-1 border-b border-border bg-background px-1.5 pt-[env(safe-area-inset-top)] text-foreground select-none">
      <NavIconButton
        icon={popup ? X : ChevronLeft}
        label={popup ? "關閉" : backLabel}
        onClick={onBack}
      />
      <div className="flex min-w-0 flex-1 items-center justify-center gap-2 px-1">
        <h1 className="min-w-0 truncate font-mono text-[15px] font-semibold tracking-tight">
          {title}
        </h1>
        {state && <StatusDot state={state} />}
      </div>
      {menu ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <NavIconButton icon={Ellipsis} label="更多選項" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            ref={menuOpen}
            align="end"
            // The open motion is Motion's (useMenuOpen), not the CSS classes: the terminal's menu
            // did not animate on a phone. The close keeps the CSS fade-out.
            className="w-60 data-[state=open]:!animate-none"
            onCloseAutoFocus={onMenuClosed}
          >
            {menu}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        // Keeps the title centred when there is no menu.
        <span aria-hidden className="size-9 shrink-0" />
      )}
    </header>
  );
}

/**
 * The menu grows from its top-right corner as it opens, with Motion; reduced motion gets a plain
 * fade. Radix mounts the content for each open, so the callback runs once per open.
 */
function useMenuOpen() {
  const reduced = useReducedMotion();
  return useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      if (reduced) {
        animate(element, { opacity: [0, 1] }, { duration: 0.12, ease: "easeOut" });
        return;
      }
      animate(
        element,
        {
          opacity: [0, 1],
          transform: ["scale(0.96) translateY(-4px)", "scale(1) translateY(0px)"],
        },
        { duration: 0.16, ease: [0.2, 0.9, 0.3, 1] },
      );
    },
    [reduced],
  );
}

export function statusText(state: TerminalState): string {
  switch (state.kind) {
    case "connecting":
      return "連線中";
    case "verifying":
      return "等待驗證";
    case "connected":
      return state.latencyMs === null ? "已連線" : `已連線，延遲 ${state.latencyMs} ms`;
    case "disconnected":
      return "已中斷";
  }
}

function StatusDot({ state }: { state: TerminalState }) {
  const reduced = useReducedMotion();
  const slow = state.kind === "connected" && (state.latencyMs ?? 0) >= SLOW_MS;
  const down = state.kind === "disconnected";
  const pending = state.kind === "connecting" || state.kind === "verifying";
  const tone = down ? "bg-destructive" : slow ? "bg-warning" : "bg-muted-foreground";
  // Pulses while the session is being set up; the pulse settles into the steady dot on connect.
  const pulse = pending && !reduced;
  return (
    <output title={statusText(state)} className="flex shrink-0 items-center gap-1.5">
      <span aria-hidden className="relative grid size-2 place-items-center">
        {state.kind === "connected" && !reduced && (
          // Once, as the session connects: a ring that fades out. Mounted again on a reconnect.
          <m.span
            className="absolute inset-0 rounded-full bg-muted-foreground"
            initial={{ scale: 1, opacity: 0.55 }}
            animate={{ scale: 3, opacity: 0 }}
            transition={{ duration: 0.8, ease: "easeOut" }}
          />
        )}
        <m.span
          className={cn("size-2 rounded-full transition-colors duration-300", tone)}
          animate={pulse ? { opacity: [1, 0.3, 1] } : { opacity: 1 }}
          transition={
            pulse ? { duration: 1.3, repeat: Infinity, ease: "easeInOut" } : { duration: 0.25 }
          }
        />
      </span>
      {/* The word only when it departs from normal (level 2). */}
      {down ? (
        <span className="text-[13px] font-medium text-destructive">已中斷</span>
      ) : slow ? (
        <span className="text-[13px] text-warning tabular-nums">
          {state.kind === "connected" ? `${state.latencyMs} ms` : ""}
        </span>
      ) : (
        <span className="sr-only">{statusText(state)}</span>
      )}
    </output>
  );
}
