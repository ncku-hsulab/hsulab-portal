import {
  ClipboardPaste,
  ExternalLink,
  PlugZap,
  RotateCw,
  Search,
  Unplug,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
} from "@ncku-hsulab/ui/dropdown-menu";
import type { TerminalState } from "./session";
import { clampFont, FONT_DEFAULT, FONT_DEFAULT_TOUCH, FONT_MAX, FONT_MIN } from "./theme";

/** The view's own settings, kept on this device: text size and the reading aid. */
export type TerminalPreferences = { fontSize: number; screenReader: boolean };

const FONT_KEY = "hsulab.terminal.fontSize";
const READER_KEY = "hsulab.terminal.screenReader";

function stored(touch: boolean): TerminalPreferences {
  const size = Number(localStorage.getItem(FONT_KEY));
  const valid = Number.isInteger(size) && size >= FONT_MIN && size <= FONT_MAX;
  return {
    fontSize: valid ? size : touch ? FONT_DEFAULT_TOUCH : FONT_DEFAULT,
    screenReader: localStorage.getItem(READER_KEY) === "1",
  };
}

export function useTerminalPreferences(touch: boolean) {
  const [preferences, setPreferences] = useState(() => stored(touch));
  const update = (next: TerminalPreferences) => {
    setPreferences(next);
    localStorage.setItem(FONT_KEY, String(next.fontSize));
    localStorage.setItem(READER_KEY, next.screenReader ? "1" : "0");
  };
  return [preferences, update] as const;
}

const mac = () => /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent);

/** The gestures on a touch screen (touch-gestures.ts), as the menu explains them. */
const GESTURES: [gesture: string, does: string][] = [
  ["點兩下", "Tab"],
  ["滑一下", "方向鍵"],
  ["兩指上下", "捲動"],
  ["兩指張合", "字級"],
];

export function TerminalMenu({
  touch,
  state,
  preferences,
  onPreferences,
  onSearch,
  onPaste,
  onSwitchAccount,
  onPopOut,
  onDisconnect,
  onReconnect,
}: {
  /** No keyboard shortcuts to show on a touch screen; the gesture list is for it. */
  touch: boolean;
  state: TerminalState;
  preferences: TerminalPreferences;
  onPreferences: (next: TerminalPreferences) => void;
  onSearch: () => void;
  onPaste: () => void;
  onSwitchAccount: (() => void) | null;
  onPopOut: (() => void) | null;
  onDisconnect: () => void;
  onReconnect: () => void;
}) {
  const open = state.kind !== "disconnected";
  return (
    <>
      <DropdownMenuItem onSelect={onSearch}>
        <Search aria-hidden />
        搜尋
        {!touch && <DropdownMenuShortcut>{mac() ? "⌘F" : "Ctrl+Shift+F"}</DropdownMenuShortcut>}
      </DropdownMenuItem>
      <DropdownMenuItem onSelect={onPaste} disabled={state.kind !== "connected"}>
        <ClipboardPaste aria-hidden />
        貼上
        {!touch && <DropdownMenuShortcut>{mac() ? "⌘V" : "Ctrl+Shift+V"}</DropdownMenuShortcut>}
      </DropdownMenuItem>
      <FontStepper
        size={preferences.fontSize}
        onStep={(delta) =>
          onPreferences({ ...preferences, fontSize: clampFont(preferences.fontSize + delta) })
        }
      />
      <DropdownMenuCheckboxItem
        checked={preferences.screenReader}
        onCheckedChange={(checked) =>
          onPreferences({ ...preferences, screenReader: checked === true })
        }
        className="items-start"
      >
        <span className="flex min-w-0 flex-col">
          朗讀輔助
          <span className="text-[12.5px] font-normal text-muted-foreground">
            給螢幕閱讀器使用，速度較慢
          </span>
        </span>
      </DropdownMenuCheckboxItem>
      {touch && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>手勢</DropdownMenuLabel>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 px-2.5 pt-0.5 pb-2 text-[14px]">
            {GESTURES.map(([gesture, does]) => (
              <div key={gesture} className="contents">
                <dt className="text-muted-foreground">{gesture}</dt>
                <dd>{does}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      <DropdownMenuSeparator />
      {onSwitchAccount && (
        <DropdownMenuItem onSelect={onSwitchAccount}>
          <UserRound aria-hidden />
          切換帳號
        </DropdownMenuItem>
      )}
      {onPopOut && (
        <DropdownMenuItem onSelect={onPopOut}>
          <ExternalLink aria-hidden />
          在新視窗開啟
        </DropdownMenuItem>
      )}
      {(onSwitchAccount || onPopOut) && <DropdownMenuSeparator />}
      {open ? (
        <DropdownMenuItem variant="destructive" onSelect={onDisconnect}>
          <Unplug aria-hidden />
          中斷連線
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem onSelect={onReconnect}>
          {state.kind === "disconnected" ? <RotateCw aria-hidden /> : <PlugZap aria-hidden />}
          重新連線
        </DropdownMenuItem>
      )}
    </>
  );
}

/**
 * 字級 as − and + beside the size. Plain buttons, not menu items, so the menu stays open while
 * the size changes; the same step is what a pinch does on a touch screen.
 */
function FontStepper({ size, onStep }: { size: number; onStep: (delta: 1 | -1) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 px-2.5 py-1.5">
      <span className="text-[15px]">字級</span>
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-label="縮小字級"
          disabled={size <= FONT_MIN}
          onClick={() => onStep(-1)}
          className="grid size-9 place-items-center rounded-full bg-muted text-[13px] font-medium text-foreground transition-colors hover:bg-muted/70 focus-inset disabled:opacity-40"
        >
          A
        </button>
        <output className="w-10 text-center font-mono text-[15px] tabular-nums" aria-live="polite">
          {size}
        </output>
        <button
          type="button"
          aria-label="放大字級"
          disabled={size >= FONT_MAX}
          onClick={() => onStep(1)}
          className="grid size-9 place-items-center rounded-full bg-muted text-[18px] font-medium text-foreground transition-colors hover:bg-muted/70 focus-inset disabled:opacity-40"
        >
          A
        </button>
      </div>
    </div>
  );
}
