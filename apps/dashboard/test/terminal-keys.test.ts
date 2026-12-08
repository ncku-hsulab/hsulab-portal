import { expect, test } from "bun:test";
import {
  consumeModifiers,
  controlCharacter,
  DOUBLE_TAP_MS,
  encodeKey,
  encodeText,
  noModifiers,
  tapModifier,
} from "../src/features/terminal/keys";

const none = { ctrl: false, alt: false };
const ctrl = { ctrl: true, alt: false };
const alt = { ctrl: false, alt: true };

test("a modifier tap applies to the next key only, then turns off", () => {
  const armed = tapModifier(noModifiers, "ctrl", 1000);
  expect(armed.ctrl).toBe("once");
  const after = consumeModifiers(armed);
  expect(after.ctrl).toBe("off");
});

test("a double tap locks a modifier, which survives keys until tapped again", () => {
  const once = tapModifier(noModifiers, "ctrl", 1000);
  const locked = tapModifier(once, "ctrl", 1000 + DOUBLE_TAP_MS - 1);
  expect(locked.ctrl).toBe("locked");
  expect(consumeModifiers(consumeModifiers(locked)).ctrl).toBe("locked");
  const off = tapModifier(locked, "ctrl", 5000);
  expect(off.ctrl).toBe("off");
});

test("two slow taps arm and disarm; a quick third tap after a lock unlocks", () => {
  const once = tapModifier(noModifiers, "alt", 1000);
  expect(tapModifier(once, "alt", 1000 + DOUBLE_TAP_MS + 1).alt).toBe("off");
  const locked = tapModifier(once, "alt", 1100);
  expect(tapModifier(locked, "alt", 1150).alt).toBe("off");
});

test("a double tap counts per modifier; Ctrl then Alt quickly arms both", () => {
  const ctrlOnce = tapModifier(noModifiers, "ctrl", 1000);
  const both = tapModifier(ctrlOnce, "alt", 1050);
  expect(both.ctrl).toBe("once");
  expect(both.alt).toBe("once");
  // Ctrl's earlier tap no longer pairs with this one: Alt tapped in between.
  expect(tapModifier(both, "ctrl", 1100).ctrl).toBe("off");
  const spent = consumeModifiers(both);
  expect([spent.ctrl, spent.alt]).toEqual(["off", "off"]);
});

test("a locked modifier stays while a one-shot one is spent", () => {
  let state = tapModifier(noModifiers, "ctrl", 0);
  state = tapModifier(state, "ctrl", 100);
  state = tapModifier(state, "alt", 1000);
  const spent = consumeModifiers(state);
  expect(spent.ctrl).toBe("locked");
  expect(spent.alt).toBe("off");
});

test("Ctrl with a character sends the VT control byte", () => {
  expect(controlCharacter("c")).toBe("\x03");
  expect(controlCharacter("C")).toBe("\x03");
  expect(controlCharacter("x")).toBe("\x18");
  expect(controlCharacter("o")).toBe("\x0f");
  expect(controlCharacter("r")).toBe("\x12");
  expect(controlCharacter("l")).toBe("\x0c");
  expect(controlCharacter("[")).toBe("\x1b");
  expect(controlCharacter(" ")).toBe("\x00");
  expect(controlCharacter("?")).toBe("\x7f");
  expect(controlCharacter("-")).toBe("\x1f");
  expect(controlCharacter("|")).toBe("|");
});

test("typed text takes the modifiers; a multi-character commit passes through", () => {
  expect(encodeText("c", ctrl)).toBe("\x03");
  expect(encodeText("b", alt)).toBe("\x1bb");
  expect(encodeText("x", { ctrl: true, alt: true })).toBe("\x1b\x18");
  expect(encodeText("~", none)).toBe("~");
  expect(encodeText("你好", ctrl)).toBe("你好");
  expect(encodeText("你", none)).toBe("你");
});

test("special keys send xterm's sequences, with modifier parameters", () => {
  expect(encodeKey("Escape", none)).toBe("\x1b");
  expect(encodeKey("Tab", none)).toBe("\t");
  expect(encodeKey("ArrowUp", none)).toBe("\x1b[A");
  expect(encodeKey("ArrowLeft", ctrl)).toBe("\x1b[1;5D");
  expect(encodeKey("ArrowRight", alt)).toBe("\x1b[1;3C");
  expect(encodeKey("Home", none)).toBe("\x1b[H");
  expect(encodeKey("End", none)).toBe("\x1b[F");
  expect(encodeKey("PageUp", none)).toBe("\x1b[5~");
  expect(encodeKey("PageDown", ctrl)).toBe("\x1b[6;5~");
  expect(encodeKey("F1", none)).toBe("\x1bOP");
  expect(encodeKey("F4", ctrl)).toBe("\x1b[1;5S");
  expect(encodeKey("F5", none)).toBe("\x1b[15~");
  expect(encodeKey("F10", none)).toBe("\x1b[21~");
  expect(encodeKey("F12", { ctrl: true, alt: true })).toBe("\x1b[24;7~");
});

test("arrows follow the remote's application cursor mode (vim, less, nano)", () => {
  expect(encodeKey("ArrowDown", none, { applicationCursor: true })).toBe("\x1bOB");
  expect(encodeKey("Home", none, { applicationCursor: true })).toBe("\x1bOH");
  // With a modifier, the CSI form is used in either mode.
  expect(encodeKey("ArrowDown", ctrl, { applicationCursor: true })).toBe("\x1b[1;5B");
});
