import { canonicalJson } from "../app-routes/gateway-config.ts";

/**
 * The RFC 8785 subset HsuLab Connect signs (hsulab-connect docs/PROTOCOL.md §3.2): integers only
 * (|n| ≤ 2^53−1, -0 written as 0), no duplicate keys, no trailing data, keys sorted by UTF-16
 * code units. `parseStrict` rejects what JSON.parse would silently accept; serialization is
 * Portal's `canonicalJson`, which gives the same bytes for such values.
 */

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | JsonValue[]
  | { [key: string]: JsonValue };

export class JcsError extends Error {}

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
        out[key] = value();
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
    return JSON.parse(match[0]) as string;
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
