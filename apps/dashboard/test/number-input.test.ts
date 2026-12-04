import { expect, test } from "bun:test";
import { cleanDigits, numberProblem, wholeNumber } from "../src/components/number-input";

test("a number field keeps digits only, without leading zeros, and may be empty", () => {
  expect(cleanDigits("08451")).toBe("8451");
  expect(cleanDigits("0")).toBe("");
  expect(cleanDigits("0", true)).toBe("0");
  expect(cleanDigits("00")).toBe("");
  expect(cleanDigits(" 8 080\n")).toBe("8080");
  expect(cleanDigits("abc")).toBe("");
  expect(cleanDigits("")).toBe("");
});

test("the range is checked: empty, too small, too big, in range", () => {
  expect(numberProblem("", 1, 65535)).toBe("必填");
  expect(numberProblem("0", 1, 65535)).toContain("1 到 65,535");
  expect(numberProblem("65536", 1, 65535)).toContain("1 到 65,535");
  expect(numberProblem("8451", 1, 65535)).toBeNull();
  expect(wholeNumber("8451", 1, 65535)).toBe(8451);
  expect(wholeNumber("", 1, 65535)).toBeNull();
  expect(wholeNumber("0", 0, 9999)).toBe(0);
});
