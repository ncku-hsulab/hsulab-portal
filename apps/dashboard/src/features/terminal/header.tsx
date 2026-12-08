import { ChevronLeft, Ellipsis, X } from "lucide-react";
import type { ReactNode } from "react";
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
 * ⋯. It never scrolls; the terminal fills the rest. The dot is the quiet form of the state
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
  return (
    <header className="terminal-header relative z-20 flex h-[calc(44px+env(safe-area-inset-top))] shrink-0 items-center gap-1 border-b border-border/70 bg-background/95 px-1.5 pt-[env(safe-area-inset-top)] select-none">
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
          <DropdownMenuContent align="end" className="w-60" onCloseAutoFocus={onMenuClosed}>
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
  const slow = state.kind === "connected" && (state.latencyMs ?? 0) >= SLOW_MS;
  const down = state.kind === "disconnected";
  return (
    <output title={statusText(state)} className="flex shrink-0 items-center gap-1.5">
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          state.kind === "connected" && !slow && "bg-label-tertiary",
          slow && "bg-warning",
          down && "bg-destructive",
          (state.kind === "connecting" || state.kind === "verifying") &&
            "animate-pulse bg-label-tertiary motion-reduce:animate-none",
        )}
      />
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
