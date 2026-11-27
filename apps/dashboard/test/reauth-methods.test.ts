import { expect, test } from "bun:test";
import { codeReady, reauthMethods } from "../src/features/account/reauth/reauth-methods";

test("the strongest method is the single primary; the rest are quiet alternatives", () => {
  expect(reauthMethods({ passkey: true, mfa: true })).toEqual({
    primary: "passkey",
    others: ["email", "totp", "recovery"],
  });
  expect(reauthMethods({ passkey: false, mfa: true })).toEqual({
    primary: "email",
    others: ["totp", "recovery"],
  });
  expect(reauthMethods({ passkey: true, mfa: false })).toEqual({
    primary: "passkey",
    others: ["email"],
  });
  expect(reauthMethods({ passkey: false, mfa: false })).toEqual({ primary: "email", others: [] });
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
