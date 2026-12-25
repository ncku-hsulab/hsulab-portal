import { expect, test } from "bun:test";
import { codeReady, reauthMethods } from "../src/features/account/reauth/reauth-methods";

const none = { passkey: false, mfa: false, oauth: [], strong: false };

test("strong methods come first; email and the recovery code follow", () => {
  expect(reauthMethods({ ...none, passkey: true, mfa: true })).toEqual({
    primary: "passkey",
    others: ["totp", "email", "recovery"],
  });
  expect(reauthMethods({ ...none, mfa: true })).toEqual({
    primary: "totp",
    others: ["email", "recovery"],
  });
  expect(reauthMethods({ ...none, oauth: ["github"] })).toEqual({
    primary: "github",
    others: ["email"],
  });
  expect(reauthMethods(none)).toEqual({ primary: "email", others: [] });
});

test("a strong session is never offered a method that would weaken it", () => {
  expect(reauthMethods({ ...none, mfa: true, strong: true })).toEqual({
    primary: "totp",
    others: [],
  });
  // Its strong method was removed meanwhile: email is what is left.
  expect(reauthMethods({ ...none, strong: true })).toEqual({ primary: "email", others: [] });
});

test("the strong level never offers email or a recovery code", () => {
  expect(reauthMethods({ ...none, passkey: true, mfa: true, oauth: ["github"] }, "strong")).toEqual(
    { primary: "passkey", others: ["totp", "github"] },
  );
  expect(reauthMethods(none, "strong")).toEqual({ primary: null, others: [] });
});

test("codes are submittable only when complete for their method", () => {
  expect(codeReady("email", "1234567")).toBe(false);
  expect(codeReady("email", "12345678")).toBe(true);
  expect(codeReady("totp", "123456")).toBe(true);
  expect(codeReady("totp", "12345a")).toBe(false);
  expect(codeReady("recovery", "  abcd-efg ")).toBe(true);
  expect(codeReady("recovery", "abcd")).toBe(false);
  expect(codeReady("passkey", "anything")).toBe(false);
});
