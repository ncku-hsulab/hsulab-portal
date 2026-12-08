/**
 * The phone key bar's logic (PROTOCOL.md 12.8): sticky Ctrl/Alt and the bytes each key sends.
 * Pure, so the modifier rules and the escape sequences are tested without a terminal.
 */

export type Modifier = "ctrl" | "alt";
/** off; once: applies to the next key, then off; locked: stays until tapped again. */
export type ModifierMode = "off" | "once" | "locked";
export type ModifierState = {
  ctrl: ModifierMode;
  alt: ModifierMode;
  /** The last modifier tap, for telling a double tap from two single taps. */
  lastTap: { key: Modifier; at: number } | null;
};

/** Two taps on the same modifier within this many milliseconds lock it. */
export const DOUBLE_TAP_MS = 350;

export const noModifiers: ModifierState = { ctrl: "off", alt: "off", lastTap: null };

/** off → once; once → locked on a double tap, else off; locked → off. */
export function tapModifier(state: ModifierState, key: Modifier, now: number): ModifierState {
  const doubleTap =
    state.lastTap?.key === key &&
    now - state.lastTap.at >= 0 &&
    now - state.lastTap.at <= DOUBLE_TAP_MS;
  const mode = state[key];
  const next: ModifierMode =
    mode === "off" ? "once" : mode === "once" ? (doubleTap ? "locked" : "off") : "off";
  // A lock ends the gesture: a third quick tap unlocks instead of locking again.
  return { ...state, [key]: next, lastTap: next === "once" ? { key, at: now } : null };
}

/** After a key was sent: a one-shot modifier is spent, a locked one stays. */
export function consumeModifiers(state: ModifierState): ModifierState {
  if (state.ctrl !== "once" && state.alt !== "once") return state;
  return {
    ...state,
    ctrl: state.ctrl === "once" ? "off" : state.ctrl,
    alt: state.alt === "once" ? "off" : state.alt,
  };
}

export const activeModifiers = (state: ModifierState) => ({
  ctrl: state.ctrl !== "off",
  alt: state.alt !== "off",
});

export const anyModifier = (state: ModifierState) => state.ctrl !== "off" || state.alt !== "off";

export type FunctionKey = `F${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12}`;
export type SpecialKey =
  | "Escape"
  | "Tab"
  | "ArrowUp"
  | "ArrowDown"
  | "ArrowRight"
  | "ArrowLeft"
  | "Home"
  | "End"
  | "PageUp"
  | "PageDown"
  | FunctionKey;

export const FUNCTION_KEYS: FunctionKey[] = [
  "F1",
  "F2",
  "F3",
  "F4",
  "F5",
  "F6",
  "F7",
  "F8",
  "F9",
  "F10",
  "F11",
  "F12",
];

const ESC = "\x1b";

/** Ctrl with a character, as a VT terminal sends it (Ctrl-C is 0x03, Ctrl-? is DEL). */
export function controlCharacter(character: string): string {
  if (character.length !== 1) return character;
  const code = character.charCodeAt(0);
  if ((code >= 0x61 && code <= 0x7a) || (code >= 0x40 && code <= 0x5f))
    return String.fromCharCode(code & 0x1f);
  switch (character) {
    case " ":
    case "2":
      return "\x00";
    case "3":
      return "\x1b";
    case "4":
      return "\x1c";
    case "5":
      return "\x1d";
    case "6":
      return "\x1e";
    case "7":
    case "-":
    case "/":
      return "\x1f";
    case "?":
    case "8":
      return "\x7f";
    default:
      return character;
  }
}

/** xterm's modifier parameter: 1 + Shift 1 + Alt 2 + Ctrl 4. */
const modifierParam = (mods: { ctrl: boolean; alt: boolean }) =>
  1 + (mods.alt ? 2 : 0) + (mods.ctrl ? 4 : 0);

const cursorFinal: Partial<Record<SpecialKey, string>> = {
  ArrowUp: "A",
  ArrowDown: "B",
  ArrowRight: "C",
  ArrowLeft: "D",
  Home: "H",
  End: "F",
};
const tildeCode: Partial<Record<SpecialKey, number>> = {
  PageUp: 5,
  PageDown: 6,
  F5: 15,
  F6: 17,
  F7: 18,
  F8: 19,
  F9: 20,
  F10: 21,
  F11: 23,
  F12: 24,
};
const ss3Function: Partial<Record<SpecialKey, string>> = { F1: "P", F2: "Q", F3: "R", F4: "S" };

/**
 * The bytes for a key from the key bar, with the active modifiers. `applicationCursor` is the
 * remote's DECCKM mode (vim, less and nano switch it on): arrows then send SS3 (`ESC O A`).
 */
export function encodeKey(
  key: SpecialKey,
  mods: { ctrl: boolean; alt: boolean },
  { applicationCursor = false }: { applicationCursor?: boolean } = {},
): string {
  const param = modifierParam(mods);
  if (key === "Escape") return mods.alt ? ESC + ESC : ESC;
  if (key === "Tab") return mods.alt ? ESC + "\t" : "\t";
  const cursor = cursorFinal[key];
  if (cursor) {
    if (param > 1) return `${ESC}[1;${param}${cursor}`;
    return applicationCursor ? `${ESC}O${cursor}` : `${ESC}[${cursor}`;
  }
  const ss3 = ss3Function[key];
  if (ss3) return param > 1 ? `${ESC}[1;${param}${ss3}` : `${ESC}O${ss3}`;
  const tilde = tildeCode[key];
  if (tilde !== undefined) return param > 1 ? `${ESC}[${tilde};${param}~` : `${ESC}[${tilde}~`;
  return "";
}

/** A character from the key bar (| ~ / -) or the on-screen keyboard, with the modifiers. */
export function encodeText(text: string, mods: { ctrl: boolean; alt: boolean }): string {
  // An IME commit or an autocorrected word is not one key press: it passes through as typed.
  if ([...text].length !== 1) return text;
  const base = mods.ctrl ? controlCharacter(text) : text;
  return mods.alt ? ESC + base : base;
}
