/**
 * Canonical JSON for signed Connect documents (hsulab-connect `docs/PROTOCOL.md` §3.2, the
 * RFC 8785 subset in `pkg/jcs`): members sorted by UTF-16 code units, no whitespace, only the
 * mandatory string escapes, integers only (|n| ≤ 2^53−1, `-0` written as `0`), no duplicate
 * keys, no trailing data. `JSON.parse` silently accepts duplicates and exponents, so the
 * reader here is a strict one of its own.
 */

export type Json = null | boolean | number | string | Json[] | JsonObject;
export type JsonObject = { [key: string]: Json };

export class JcsError extends Error {
  readonly code: "jcs_syntax" | "jcs_number" | "jcs_duplicate_key" | "jcs_trailing";

  constructor(
    code: "jcs_syntax" | "jcs_number" | "jcs_duplicate_key" | "jcs_trailing",
    message: string,
  ) {
    super(message);
    this.code = code;
  }
}

const MAX_SAFE = Number.MAX_SAFE_INTEGER;

/**
 * A string with a lone UTF-16 surrogate (from a `\uD800`-style escape or raw text): not Unicode text,
 * so not RFC 8785 input. The Go peer (pkg/jcs) refuses it too.
 */
export const hasLoneSurrogate = (text: string): boolean =>
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(text);

/** An own, enumerable data property, even for `__proto__`: assignment would set the prototype instead. */
function defineMember(object: JsonObject, key: string, value: Json): void {
  Object.defineProperty(object, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Parses JSON text, refusing anything the canonical form cannot represent. */
export function parseStrict(text: string): Json {
  let at = 0;
  const fail = (message: string): never => {
    throw new JcsError("jcs_syntax", `${message} at ${at}`);
  };
  const space = () => {
    while (at < text.length && " \t\n\r".includes(text[at]!)) at++;
  };
  const literal = (word: string, value: Json): Json => {
    if (text.startsWith(word, at)) {
      at += word.length;
      return value;
    }
    return fail("unexpected token");
  };
  function string(): string {
    at++; // opening quote
    let out = "";
    while (at < text.length) {
      const char = text[at]!;
      if (char === '"') {
        at++;
        if (hasLoneSurrogate(out)) return fail("lone surrogate");
        return out;
      }
      if (char.charCodeAt(0) < 0x20) fail("control character in string");
      if (char !== "\\") {
        out += char;
        at++;
        continue;
      }
      const escape = text[at + 1];
      const simple: Record<string, string> = {
        '"': '"',
        "\\": "\\",
        "/": "/",
        b: "\b",
        f: "\f",
        n: "\n",
        r: "\r",
        t: "\t",
      };
      if (escape !== undefined && escape in simple) {
        out += simple[escape];
        at += 2;
      } else if (escape === "u") {
        const hex = text.slice(at + 2, at + 6);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail("bad unicode escape");
        out += String.fromCharCode(Number.parseInt(hex, 16));
        at += 6;
      } else fail("bad escape");
    }
    return fail("unterminated string");
  }
  function number(): number {
    const match = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(text.slice(at));
    if (!match) return fail("bad number");
    if (match[2] || match[3]) throw new JcsError("jcs_number", "only integers are allowed");
    at += match[0].length;
    const value = Number(match[0]);
    if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_SAFE)
      throw new JcsError("jcs_number", "integer out of range");
    return value === 0 ? 0 : value;
  }
  function value(): Json {
    space();
    const char = text[at];
    if (char === "{") {
      at++;
      const object: JsonObject = {};
      const seen = new Set<string>();
      space();
      if (text[at] === "}") {
        at++;
        return object;
      }
      for (;;) {
        space();
        if (text[at] !== '"') fail("expected a key");
        const key = string();
        if (seen.has(key)) throw new JcsError("jcs_duplicate_key", `duplicate key ${key}`);
        seen.add(key);
        space();
        if (text[at] !== ":") fail("expected :");
        at++;
        defineMember(object, key, value());
        space();
        if (text[at] === ",") {
          at++;
          continue;
        }
        if (text[at] === "}") {
          at++;
          return object;
        }
        fail("expected , or }");
      }
    }
    if (char === "[") {
      at++;
      const array: Json[] = [];
      space();
      if (text[at] === "]") {
        at++;
        return array;
      }
      for (;;) {
        array.push(value());
        space();
        if (text[at] === ",") {
          at++;
          continue;
        }
        if (text[at] === "]") {
          at++;
          return array;
        }
        fail("expected , or ]");
      }
    }
    if (char === '"') return string();
    if (char === "t") return literal("true", true);
    if (char === "f") return literal("false", false);
    if (char === "n") return literal("null", null);
    if (char === "-" || (char !== undefined && char >= "0" && char <= "9")) return number();
    return fail("unexpected token");
  }
  const result = value();
  space();
  if (at !== text.length) throw new JcsError("jcs_trailing", "trailing data");
  return result;
}

/** The canonical text of a JSON value. */
export function canonicalize(value: Json): string {
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new JcsError("jcs_number", "only integers are allowed");
    return value === 0 ? "0" : String(value);
  }
  // JSON.stringify writes exactly the mandatory escapes, lowercase \u00xx for other controls.
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  // Default string order compares UTF-16 code units, as RFC 8785 requires.
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalize(value[key]!)}`).join(",")}}`;
}

export const canonicalBytes = (value: Json): Uint8Array =>
  new TextEncoder().encode(canonicalize(value));

export const isObject = (value: Json | undefined): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** The canonical text of a JSON text (strict parse, then canonical form); throws JcsError on anything RFC 8785 refuses. */
export function canonicalizeText(text: string): string {
  return canonicalize(parseStrict(text));
}

/** Whether `bytes` are exactly the canonical UTF-8 form of themselves (invalid UTF-8 is not). */
export function isCanonical(bytes: Uint8Array): boolean {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return canonicalizeText(text) === text;
  } catch {
    return false;
  }
}
