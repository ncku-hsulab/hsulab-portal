import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalize,
  canonicalizeText,
  isCanonical,
  JcsError,
  parseStrict,
} from "../../../packages/connect-jcs.ts";

const codeOf = (fn: () => unknown) => {
  try {
    fn();
  } catch (error) {
    return error instanceof JcsError ? error.code : "other";
  }
  return "none";
};

test("a __proto__ member stays a member of the parsed object and of its canonical form", () => {
  const value = parseStrict('{"b":1,"__proto__":{"x":2}}') as Record<string, unknown>;
  assert.deepEqual(Object.keys(value).sort(), ["__proto__", "b"]);
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
  assert.equal(canonicalize(value as never), '{"__proto__":{"x":2},"b":1}');
  assert.equal(canonicalizeText('{"b":1,"__proto__":{"x":2}}'), '{"__proto__":{"x":2},"b":1}');
});

test("a duplicate __proto__ key is refused with jcs_duplicate_key", () => {
  assert.equal(
    codeOf(() => parseStrict('{"__proto__":1,"__proto__":2}')),
    "jcs_duplicate_key",
  );
});

test("lone surrogates are refused, escaped or raw; a surrogate pair is kept", () => {
  for (const text of ['"\\ud800"', '"\\udc00"', '"a\\ud83dz"', '"\\ud83d\\ude00\\ud800"'])
    assert.throws(() => parseStrict(text), JcsError, text);
  assert.throws(() => parseStrict(`"a\uD800"`), JcsError, "raw lone high surrogate");
  assert.equal(parseStrict('"\\ud83d\\ude00"'), "\u{1f600}");
});

test("only integers pass; trailing data is refused with its own code", () => {
  assert.equal(
    codeOf(() => parseStrict("1.5")),
    "jcs_number",
  );
  assert.equal(
    codeOf(() => parseStrict("1e3")),
    "jcs_number",
  );
  assert.equal(
    codeOf(() => parseStrict("1 2")),
    "jcs_trailing",
  );
  assert.equal(
    codeOf(() => canonicalize(2 ** 60)),
    "jcs_number",
  );
});

test("isCanonical accepts only the exact canonical UTF-8 form", () => {
  const enc = (text: string) => new TextEncoder().encode(text);
  assert.equal(isCanonical(enc('{"a":1,"b":[true,null]}')), true);
  assert.equal(isCanonical(enc('{"b":1,"a":1}')), false);
  assert.equal(isCanonical(enc('{"a": 1}')), false);
  assert.equal(isCanonical(new Uint8Array([0x22, 0xff, 0x22])), false);
});
