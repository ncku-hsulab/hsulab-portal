import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalize, JcsError, parseStrict } from "../src/features/connect-bridge/jcs.ts";

test("a __proto__ member stays a member of the parsed object and of its canonical form", () => {
  const value = parseStrict('{"b":1,"__proto__":{"x":2}}') as Record<string, unknown>;
  assert.deepEqual(Object.keys(value).sort(), ["__proto__", "b"]);
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
  assert.equal(canonicalize('{"b":1,"__proto__":{"x":2}}'), '{"__proto__":{"x":2},"b":1}');
});

test("a duplicate __proto__ key is refused", () => {
  assert.throws(() => parseStrict('{"__proto__":1,"__proto__":2}'), JcsError);
});

test("lone surrogates are refused, escaped or raw; a surrogate pair is kept", () => {
  for (const text of ['"\\ud800"', '"\\udc00"', '"a\\ud83dz"', '"\\ud83d\\ude00\\ud800"'])
    assert.throws(() => parseStrict(text), JcsError, text);
  assert.throws(() => parseStrict(`"a\uD800"`), JcsError, "raw lone high surrogate");
  assert.equal(parseStrict('"\\ud83d\\ude00"'), "\u{1f600}");
});
