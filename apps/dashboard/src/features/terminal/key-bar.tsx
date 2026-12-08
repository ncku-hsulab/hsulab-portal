import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ClipboardPaste } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { FUNCTION_KEYS, type Modifier, type ModifierState, type SpecialKey } from "./keys";

/**
 * The key bar above a phone's keyboard (PROTOCOL.md 12.8): the keys a software keyboard lacks.
 * Its buttons never take focus, so the keyboard stays up. Ctrl and Alt are sticky: a tap
 * applies them to the next key, a double tap locks them; the state shows on the key. Arrows
 * and page keys repeat while held.
 */

const REPEAT_DELAY_MS = 420;
const REPEAT_EVERY_MS = 70;

type Props = {
  modifiers: ModifierState;
  onModifier: (key: Modifier) => void;
  onKey: (key: SpecialKey) => void;
  onText: (text: string) => void;
  onPaste: () => void;
};

export function KeyBar({ modifiers, onModifier, onKey, onText, onPaste }: Props) {
  const [functions, setFunctions] = useState(false);
  return (
    <div
      role="toolbar"
      aria-label="特殊按鍵"
      className="key-bar shrink-0 border-t border-border/70 bg-secondary px-1.5 pt-1.5 select-none"
    >
      {functions && (
        <div className="mb-1 grid grid-cols-12 gap-1">
          {FUNCTION_KEYS.map((key) => (
            <Key key={key} label={key} onPress={() => onKey(key)} small />
          ))}
        </div>
      )}
      <div className="grid grid-cols-8 gap-1">
        <Key label="Esc" onPress={() => onKey("Escape")} />
        <Key label="Tab" onPress={() => onKey("Tab")} />
        <ModifierKey name="ctrl" label="Ctrl" mode={modifiers.ctrl} onPress={onModifier} />
        <ModifierKey name="alt" label="Alt" mode={modifiers.alt} onPress={onModifier} />
        <Key
          label={<ArrowLeft className="size-4" />}
          name="左"
          onPress={() => onKey("ArrowLeft")}
          repeat
        />
        <Key
          label={<ArrowUp className="size-4" />}
          name="上"
          onPress={() => onKey("ArrowUp")}
          repeat
        />
        <Key
          label={<ArrowDown className="size-4" />}
          name="下"
          onPress={() => onKey("ArrowDown")}
          repeat
        />
        <Key
          label={<ArrowRight className="size-4" />}
          name="右"
          onPress={() => onKey("ArrowRight")}
          repeat
        />
      </div>
      <div className="mt-1 grid grid-cols-[repeat(4,minmax(0,1.15fr))_repeat(4,minmax(0,0.8fr))_minmax(0,1.1fr)_minmax(0,1.1fr)] gap-1">
        <Key label="Home" onPress={() => onKey("Home")} small />
        <Key label="End" onPress={() => onKey("End")} small />
        <Key label="PgUp" onPress={() => onKey("PageUp")} small repeat />
        <Key label="PgDn" onPress={() => onKey("PageDown")} small repeat />
        {["|", "~", "/", "-"].map((text) => (
          <Key key={text} label={text} onPress={() => onText(text)} mono />
        ))}
        <Key
          label="Fn"
          name={functions ? "收起 F1–F12" : "F1–F12"}
          pressed={functions}
          onPress={() => setFunctions((value) => !value)}
          small
        />
        <Key label={<ClipboardPaste className="size-4" />} name="貼上" onPress={onPaste} />
      </div>
    </div>
  );
}

function ModifierKey({
  name,
  label,
  mode,
  onPress,
}: {
  name: Modifier;
  label: string;
  mode: ModifierState["ctrl"];
  onPress: (key: Modifier) => void;
}) {
  return (
    <Key
      label={
        <span className="relative">
          {label}
          {/* Locked: a bar under the label, so the state does not rest on colour alone. */}
          {mode === "locked" && (
            <span
              aria-hidden
              className="absolute inset-x-0 -bottom-1 h-0.5 rounded-full bg-current"
            />
          )}
        </span>
      }
      name={`${label}${mode === "locked" ? "（已鎖定）" : mode === "once" ? "（下一個按鍵）" : ""}`}
      pressed={mode !== "off"}
      tone={mode === "locked" ? "locked" : mode === "once" ? "armed" : "default"}
      onPress={() => onPress(name)}
    />
  );
}

function Key({
  label,
  name,
  onPress,
  pressed,
  repeat = false,
  small = false,
  mono = false,
  tone = "default",
}: {
  label: ReactNode;
  /** The accessible name when the label is an icon or abbreviated. */
  name?: string;
  onPress: () => void;
  pressed?: boolean;
  repeat?: boolean;
  small?: boolean;
  mono?: boolean;
  tone?: "default" | "armed" | "locked";
}) {
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const fromPointer = useRef(false);
  const latest = useRef(onPress);
  useEffect(() => {
    latest.current = onPress;
  });
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const down = (event: PointerEvent<HTMLButtonElement>) => {
    // Keep focus (and the software keyboard) on the terminal.
    event.preventDefault();
    if (!repeat) return;
    fromPointer.current = true;
    latest.current();
    const again = (delay: number) => {
      timer.current = setTimeout(() => {
        latest.current();
        again(REPEAT_EVERY_MS);
      }, delay);
    };
    again(REPEAT_DELAY_MS);
  };
  return (
    <button
      type="button"
      aria-label={name}
      aria-pressed={pressed}
      onPointerDown={down}
      onMouseDown={(event) => event.preventDefault()}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onContextMenu={(event) => event.preventDefault()}
      onClick={() => {
        // A repeating key already fired on pointer down; a keyboard press arrives as a click.
        if (fromPointer.current) {
          fromPointer.current = false;
          return;
        }
        latest.current();
      }}
      className={cn(
        "flex h-10 min-w-0 items-center justify-center rounded-[9px] text-[15px] font-medium shadow-[0_1px_0_rgb(0_0_0/0.12)] transition-colors duration-100 focus-inset [-webkit-touch-callout:none] active:bg-muted",
        small && "text-[12.5px]",
        mono && "font-mono text-[17px]",
        tone === "default" &&
          (pressed ? "bg-accent text-accent-foreground" : "bg-card text-foreground"),
        tone === "armed" && "bg-accent text-accent-foreground",
        tone === "locked" && "bg-primary text-primary-foreground active:bg-primary/85",
      )}
    >
      {label}
    </button>
  );
}
