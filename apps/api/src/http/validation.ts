import type { ZodError } from "zod";

/**
 * A request the schema refused, as a stable answer instead of the raw ZodError:
 * `{ success: false, error: <code>, fields: ["upstream.host", …] }`. `success: false` stays so
 * clients that test for it keep working; `error` is a code like any other refusal.
 * - `host_too_long`: an upstream host past 253 characters (位址太長).
 * - `invalid_input`: anything else; `fields` says where.
 */
export function validationAnswer(error: ZodError) {
  const fields = [...new Set(error.issues.map((issue) => issue.path.join(".")))].slice(0, 20);
  const hostTooLong = error.issues.some(
    (issue) => issue.code === "too_big" && issue.path.at(-1) === "host",
  );
  return {
    success: false as const,
    error: hostTooLong ? "host_too_long" : "invalid_input",
    fields,
  };
}
