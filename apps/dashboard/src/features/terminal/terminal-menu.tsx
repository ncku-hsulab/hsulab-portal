import {
  ClipboardPaste,
  ExternalLink,
  PlugZap,
  RotateCw,
  Search,
  Type,
  Unplug,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
} from "@ncku-hsulab/ui/dropdown-menu";
import type { TerminalState } from "./session";
import { FONT_SIZES } from "./theme";

/** The view's own settings, kept on this device: text size and screen reader mode. */
export type TerminalPreferences = { fontSize: number; screenReader: boolean };

const FONT_KEY = "hsulab.terminal.fontSize";
const READER_KEY = "hsulab.terminal.screenReader";

function stored(touch: boolean): TerminalPreferences {
  const size = Number(localStorage.getItem(FONT_KEY));
  return {
    fontSize: FONT_SIZES.some((choice) => choice.size === size) ? size : touch ? 12 : 14,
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
  /** No keyboard shortcuts to show on a touch screen. */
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
  const sizes = (
    <DropdownMenuRadioGroup
      value={String(preferences.fontSize)}
      onValueChange={(value) => onPreferences({ ...preferences, fontSize: Number(value) })}
    >
      {FONT_SIZES.map((choice) => (
        <DropdownMenuRadioItem key={choice.size} value={String(choice.size)}>
          {choice.label}
          <DropdownMenuShortcut>{choice.size}</DropdownMenuShortcut>
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuRadioGroup>
  );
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
      {touch ? (
        // A phone has no room beside the menu for a submenu; the sizes sit in the menu itself.
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel>字級</DropdownMenuLabel>
          {sizes}
          <DropdownMenuSeparator />
        </>
      ) : (
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Type aria-hidden />
            字級
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>{sizes}</DropdownMenuSubContent>
        </DropdownMenuSub>
      )}
      <DropdownMenuCheckboxItem
        checked={preferences.screenReader}
        onCheckedChange={(checked) =>
          onPreferences({ ...preferences, screenReader: checked === true })
        }
      >
        螢幕閱讀器模式
      </DropdownMenuCheckboxItem>
      {(onSwitchAccount || onPopOut) && <DropdownMenuSeparator />}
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
      <DropdownMenuSeparator />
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
