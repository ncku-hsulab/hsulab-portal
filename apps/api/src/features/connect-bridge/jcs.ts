import { canonicalJson } from "../app-routes/gateway-config.ts";

/**
 * The RFC 8785 subset HsuLab Connect signs (hsulab-connect docs/PROTOCOL.md §3.2): integers only
 * (|n| ≤ 2^53−1, -0 written as 0), no duplicate keys, no trailing data, keys sorted by UTF-16
 * code units. `parseStrict` rejects what JSON.parse would silently accept (duplicate keys, lone
 * surrogates, which are not Unicode text and which the Go verifier turns into U+FFFD). Members are
 * defined as own properties, so a `__proto__` key stays a member (plain assignment would set the
 * prototype and drop it). Serialization is Portal's `canonicalJson`, which gives the same bytes for
 * such values.
 */

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export class JcsError extends Error {}

/**
 * A string with a lone UTF-16 surrogate, from a `\uD800`-style escape or raw text. Such a string is
 * not Unicode text (RFC 8785 input is well-formed); the Go peer (pkg/jcs) cannot represent it either.
 */
export const hasLoneSurrogate = (text: string): boolean =>
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);

/** An own, enumerable data property, even for `__proto__`: assignment would set the prototype instead. */
function defineMember(object: Record<string, JsonValue>, key: string, value: JsonValue): void {
  Object.defineProperty(object, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

export function parseStrict(text: string): JsonValue {
  let at = 0;
  const fail = (why: string): never => {
    throw new JcsError(`${why} at ${at}`);
  };
  const space = () => {
    while (at < text.length && " \t\n\r".includes(text[at]!)) at++;
  };
  const value = (): JsonValue => {
    space();
    const char = text[at];
    if (char === "{") {
      at++;
      const out: Record<string, JsonValue> = {};
      space();
      if (text[at] === "}") {
        at++;
        return out;
      }
      for (;;) {
        space();
        if (text[at] !== '"') fail("expected key");
        const key = string();
        if (Object.prototype.hasOwnProperty.call(out, key)) fail("duplicate key");
        space();
        if (text[at] !== ":") fail("expected colon");
        at++;
        defineMember(out, key, value());
        space();
        if (text[at] === ",") {
          at++;
          continue;
        }
        if (text[at] === "}") {
          at++;
          return out;
        }
        fail("expected , or }");
      }
    }
    if (char === "[") {
      at++;
      const out: JsonValue[] = [];
      space();
      if (text[at] === "]") {
        at++;
        return out;
      }
      for (;;) {
        out.push(value());
        space();
        if (text[at] === ",") {
          at++;
          continue;
        }
        if (text[at] === "]") {
          at++;
          return out;
        }
        fail("expected , or ]");
      }
    }
    if (char === '"') return string();
    for (const [word, result] of [
      ["true", true],
      ["false", false],
      ["null", null],
    ] as const)
      if (text.startsWith(word, at)) {
        at += word.length;
        return result;
      }
    const number = /^-?(?:0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(at));
    if (!number) return fail("unexpected character");
    if (number[1] || number[2]) fail("only integers are allowed");
    at += number[0].length;
    const parsed = Number(number[0]);
    if (!Number.isSafeInteger(parsed)) fail("integer out of range");
    return Object.is(parsed, -0) ? 0 : parsed;
  };
  const string = (): string => {
    const match = /^"(?:[^"\\]|\\(?:["\\/bfnrt]|u[0-9A-Fa-f]{4}))*"/.exec(text.slice(at));
    // Raw control characters must be escaped in JSON.
    if (!match || [...match[0]].some((char) => char.charCodeAt(0) < 0x20))
      return fail("invalid string");
    at += match[0].length;
    const decoded = JSON.parse(match[0]) as string;
    if (hasLoneSurrogate(decoded)) return fail("lone surrogate");
    return decoded;
  };
  const result = value();
  space();
  if (at !== text.length) fail("trailing data");
  return result;
}

/** The canonical bytes of a JSON text, or a JcsError. */
export function canonicalize(text: string): string {
  return canonicalJson(parseStrict(text));
}

/** Whether `bytes` are exactly the canonical form of themselves. */
export function isCanonical(bytes: Buffer): boolean {
  try {
    const text = bytes.toString("utf8");
    return Buffer.from(text, "utf8").equals(bytes) && canonicalize(text) === text;
  } catch {
    return false;
  }
}
