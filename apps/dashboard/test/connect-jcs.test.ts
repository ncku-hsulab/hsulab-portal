import { expect, test } from "bun:test";
import {
  canonicalize,
  JcsError,
  parseStrict,
  type Json,
} from "../src/features/connect/signing/jcs";

test("a __proto__ member stays a member, and its canonical form keeps it", () => {
  const value = parseStrict('{"b":1,"__proto__":{"x":2}}') as Record<string, unknown>;
  expect(Object.keys(value).sort()).toEqual(["__proto__", "b"]);
  expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
  expect(canonicalize(value as Json)).toBe('{"__proto__":{"x":2},"b":1}');
});

test("a duplicate __proto__ key is refused", () => {
  expect(() => parseStrict('{"__proto__":1,"__proto__":2}')).toThrow(JcsError);
});

test("lone surrogates are refused, escaped or raw; a surrogate pair is kept", () => {
  for (const text of ['"\\ud800"', '"\\udc00"', '"a\\ud83dz"', '"\\ud83d\\ude00\\ud800"'])
    expect(() => parseStrict(text)).toThrow(JcsError);
  expect(() => parseStrict(`"a\uD800"`)).toThrow(JcsError);
  expect(parseStrict('"\\ud83d\\ude00"')).toBe("\u{1f600}");
});
