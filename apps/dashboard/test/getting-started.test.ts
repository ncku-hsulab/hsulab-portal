import { expect, test } from "bun:test";
import {
  cardSnoozeMs,
  cardVisible,
  emptyMemory,
  memoryKey,
  menuLabel,
  nextItem,
  parseMemory,
  planItems,
  progressOf,
  shouldAutoOpen,
  type Facts,
} from "../src/features/getting-started/model";

const fresh: Facts = {
  passkeys: 0,
  signing: null,
  mfa: { available: true, enabled: false },
  linked: { offered: 2, linked: 0 },
  inApp: false,
  install: "prompt",
  push: "ask",
};

const ids = (facts: Facts) => planItems(facts).map((item) => `${item.id}:${item.status}`);

test("a new account on a new device: every item to do, signing only for signers", () => {
  expect(ids(fresh)).toEqual([
    "passkey:todo",
    "mfa:todo",
    "linked:todo",
    "install:todo",
    "push:todo",
  ]);
  expect(ids({ ...fresh, signing: "missing" })).toContain("signing:blocked");
  expect(ids({ ...fresh, passkeys: 1, signing: "missing" })).toContain("signing:todo");
  expect(ids({ ...fresh, passkeys: 1, signing: "chain" })).toContain("signing:done");
});

test("items that cannot apply are left out", () => {
  const none = planItems({
    ...fresh,
    mfa: { available: false, enabled: false },
    linked: { offered: 0, linked: 0 },
    install: "unavailable",
    push: "unavailable",
  });
  expect(none.map((item) => item.id)).toEqual(["passkey"]);
});

test("an in-app browser leads the device group and blocks the rest of it", () => {
  expect(ids({ ...fresh, inApp: true, install: "open-in-browser", push: "unknown" })).toEqual([
    "passkey:todo",
    "mfa:todo",
    "linked:todo",
    "browser:todo",
    "install:blocked",
    "push:blocked",
  ]);
  // iPhone in Safari: push needs the home-screen app first.
  expect(ids({ ...fresh, install: "ios", push: "install-first" })).toContain("push:blocked");
});

test("progress counts known items; unknown ones hold the automatic opening", () => {
  const done = planItems({ ...fresh, passkeys: 2, install: "installed", push: "done" });
  expect(progressOf(done)).toEqual({ done: 3, total: 5, left: 2, pending: false });
  expect(nextItem(done)?.id).toBe("mfa");
  const reading = planItems({ ...fresh, passkeys: undefined, push: "unknown" });
  expect(progressOf(reading).pending).toBe(true);
  expect(shouldAutoOpen(progressOf(reading), emptyMemory, false)).toBe(false);
});

test("opens by itself once, only when idle and something is left", () => {
  const progress = progressOf(planItems(fresh));
  expect(shouldAutoOpen(progress, emptyMemory, false)).toBe(true);
  expect(shouldAutoOpen(progress, emptyMemory, true)).toBe(false);
  expect(shouldAutoOpen(progress, { ...emptyMemory, shown: true }, false)).toBe(false);
  const all = progressOf(
    planItems({
      ...fresh,
      passkeys: 1,
      mfa: { available: true, enabled: true },
      linked: { offered: 2, linked: 1 },
      install: "installed",
      push: "done",
    }),
  );
  expect(all.left).toBe(0);
  expect(shouldAutoOpen(all, emptyMemory, false)).toBe(false);
  expect(menuLabel(all)).toBe("開始使用");
  expect(menuLabel(progress)).toBe("開始使用 · 5");
});

test("the home card: after the screen was seen, back 7 days after ✕", () => {
  const progress = progressOf(planItems(fresh));
  const now = 1_000_000;
  expect(cardVisible(progress, emptyMemory, now)).toBe(false);
  const seen = { ...emptyMemory, shown: true };
  expect(cardVisible(progress, seen, now)).toBe(true);
  const hidden = { ...seen, cardHiddenUntil: now + cardSnoozeMs };
  expect(cardVisible(progress, hidden, now)).toBe(false);
  expect(cardVisible(progress, hidden, now + cardSnoozeMs)).toBe(true);
});

test("memory is per account and tolerates odd values", () => {
  expect(memoryKey("u1")).not.toBe(memoryKey("u2"));
  expect(parseMemory('{"shown":true,"installed":true,"cardHiddenUntil":5}')).toEqual({
    shown: true,
    installed: true,
    cardHiddenUntil: 5,
  });
  expect(parseMemory("nope")).toEqual(emptyMemory);
  expect(parseMemory('{"shown":"yes","cardHiddenUntil":"soon"}')).toEqual(emptyMemory);
});
