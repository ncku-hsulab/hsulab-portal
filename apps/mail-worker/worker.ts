import { createHash, timingSafeEqual } from "node:crypto";

const MAX_BYTES = 65_536;
const reply = (body: object, status = 200, retryAfter?: string) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...(retryAfter ? { "Retry-After": retryAfter } : {}) },
  });

function sameToken(provided: string, expected: string): boolean {
  return timingSafeEqual(
    createHash("sha256").update(provided).digest(),
    createHash("sha256").update(expected).digest(),
  );
}

async function readBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new Error("empty_body");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BYTES) {
        await reader.cancel();
        throw new Error("body_too_large");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

export default {
  async fetch(request, env): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path === "/health" && request.method === "GET") return reply({ ok: true });
    if (path !== "/send") return reply({ error: "not_found" }, 404);
    if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
    if (
      !/^[a-f0-9]{64}$/.test(env.PORTAL_TOKEN ?? "") ||
      !/^[a-f0-9]{64}$/.test(env.WEBSITE_TOKEN ?? "")
    )
      return reply({ error: "mail_not_configured" }, 503);
    const token = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1] ?? "";
    // Compare both even on failure; each application has an independently revocable secret.
    const portal = sameToken(token, env.PORTAL_TOKEN);
    const website = sameToken(token, env.WEBSITE_TOKEN);
    if (!portal && !website) return reply({ error: "unauthorized" }, 401);
    if (request.headers.get("Content-Type")?.split(";")[0]?.trim() !== "application/json")
      return reply({ error: "json_required" }, 415);
    let input: unknown;
    try {
      input = await readBody(request);
    } catch (error) {
      return reply(
        { error: "invalid_body" },
        error instanceof Error && error.message === "body_too_large" ? 413 : 400,
      );
    }
    if (!input || typeof input !== "object" || Array.isArray(input))
      return reply({ error: "invalid_message" }, 400);
    const message = input as Record<string, unknown>;
    const { to, subject, text } = message;
    if (
      Object.keys(message).some((key) => !["to", "subject", "text"].includes(key)) ||
      typeof to !== "string" ||
      typeof subject !== "string" ||
      typeof text !== "string" ||
      !subject.length ||
      subject.length > 160 ||
      /[\r\n]/.test(subject) ||
      subject.includes("\0") ||
      !text.length ||
      text.length > 8_000 ||
      text.includes("\x00")
    )
      return reply({ error: "invalid_message" }, 400);
    if (!env.ALLOWED_RECIPIENTS.some((address) => address === to))
      return reply({ error: "recipient_not_allowed" }, 403);
    const client = portal ? "portal" : "website";
    // ponytail: the native limit is per Cloudflare location; exact daily quotas belong in each NAS outbox DB.
    if (!(await env.SEND_LIMIT.limit({ key: client })).success)
      return reply({ error: "rate_limited" }, 429, "60");
    const html = `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>")}</p>`;
    try {
      const result = await env.EMAIL.send({ from: "noreply@hsulab.net", to, subject, text, html });
      console.log(JSON.stringify({ event: "mail.accepted", client, messageId: result.messageId }));
      return reply({ accepted: true, messageId: result.messageId }, 202);
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error && typeof error.code === "string"
          ? error.code
          : "E_DELIVERY_FAILED";
      // No addresses, subjects, bodies or verification codes in Worker logs.
      console.error(JSON.stringify({ event: "mail.failed", client, code }));
      if (["E_RECIPIENT_NOT_ALLOWED", "E_RECIPIENT_SUPPRESSED"].includes(code))
        return reply({ error: "recipient_unavailable" }, 422);
      if (["E_RATE_LIMIT_EXCEEDED", "E_DAILY_LIMIT_EXCEEDED"].includes(code))
        return reply({ error: "provider_rate_limited" }, 429, "60");
      return reply({ error: "delivery_failed" }, 502);
    }
  },
} satisfies ExportedHandler<Env>;
