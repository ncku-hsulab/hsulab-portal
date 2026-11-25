import { createHash, timingSafeEqual } from "node:crypto";
import { Resend } from "resend";
import { email } from "zod/mini";

const MAX_BYTES = 65_536;
const recipientAddress = email();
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
      to.length > 254 ||
      !recipientAddress.safeParse(to).success ||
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
    const client = portal ? "portal" : "website";
    // ponytail: the native limit is per Cloudflare location; exact daily quotas belong in each NAS outbox DB.
    if (!(await env.SEND_LIMIT.limit({ key: client })).success)
      return reply({ error: "rate_limited" }, 429, "60");
    if (!env.RESEND_API_KEY) return reply({ error: "mail_not_configured" }, 503);

    const html = `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r?\n/g, "<br>")}</p>`;
    const resend = new Resend(env.RESEND_API_KEY, { baseUrl: "https://api.resend.com" });
    const email = { from: "noreply@hsulab.net", to, subject, text, html };
    const options = {
      idempotencyKey: `${client}/${crypto.randomUUID()}`,
      signal: AbortSignal.timeout(8_000),
      // Workers only support follow and manual. Keep the API key on the original host.
      redirect: "manual" as const,
    };
    let { data, error, headers } = await resend.emails.send(email, options);
    if (error && (error.statusCode === null || error.statusCode >= 500)) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      if (!options.signal.aborted)
        ({ data, error, headers } = await resend.emails.send(email, options));
    }
    if (!error && typeof data?.id === "string" && /^[\w-]{1,128}$/.test(data.id)) {
      console.log(JSON.stringify({ event: "mail.accepted", client, messageId: data.id }));
      return reply({ accepted: true, messageId: data.id }, 202);
    }
    // Provider error details may contain recipient data.
    console.error(JSON.stringify({ event: "mail.failed", client, status: error?.statusCode }));
    if (error?.statusCode === 422) return reply({ error: "recipient_unavailable" }, 422);
    if (error?.statusCode === 429)
      return reply({ error: "provider_rate_limited" }, 429, headers?.["retry-after"] ?? "60");
    return reply({ error: "delivery_failed" }, 502);
  },
} satisfies ExportedHandler<Env>;
