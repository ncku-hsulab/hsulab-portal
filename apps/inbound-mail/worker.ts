import { verifyMailRequest } from "../../packages/mail-auth.ts";

const maxMailBytes = 25 * 1024 * 1024;
const reply = (error: string, status: number) =>
  Response.json(
    { error },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );

async function storage(env: Env, path: string, options: RequestInit) {
  const response = await fetch(`${env.STORAGE_ORIGIN}/api/v1/internal${path}`, {
    ...options,
    redirect: "manual",
    signal: AbortSignal.timeout(45_000),
    headers: { ...options.headers, Authorization: `Bearer ${env.STORAGE_TOKEN}` },
  });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new Error("mail_storage_redirect");
  }
  return response;
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health")
      return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    if (
      !/^\/mail\/(mailboxes|messages(?:\/[a-f0-9-]{36}(?:\/(state|trash|restore|raw|attachments\/[a-f0-9-]{36}))?)?)$/.test(
        url.pathname,
      )
    )
      return reply("not_found", 404);
    if (!env.STORAGE_TOKEN || !env.ASSERTION_PUBLIC_JWK) return reply("unavailable", 503);
    const token = request.headers.get("Authorization")?.replace(/^Bearer /, "") ?? "";
    if (token.length > 4096) return reply("unauthorized", 401);
    let body: Uint8Array;
    try {
      const reader = request.body?.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      if (reader)
        try {
          for (;;) {
            const part = await reader.read();
            if (part.done) break;
            length += part.value.byteLength;
            if (length > 16_384) {
              await reader.cancel();
              return reply("body_too_large", 413);
            }
            chunks.push(part.value);
          }
        } finally {
          reader.releaseLock();
        }
      body = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.length;
      }
      const actor = await verifyMailRequest(
        env.ASSERTION_PUBLIC_JWK,
        token,
        request.method,
        url.pathname + url.search,
        body,
      );
      if (!(await env.READ_LIMIT.limit({ key: actor.id })).success)
        return reply("rate_limited", 429);
    } catch {
      return reply("unauthorized", 401);
    }
    try {
      const response = await storage(env, url.pathname + url.search, {
        method: request.method,
        ...(body.length ? { body: new Uint8Array(body).buffer } : {}),
        headers: { "Content-Type": "application/json", "X-Mail-Assertion": token },
      });
      const headers = new Headers(response.headers);
      headers.set("Cache-Control", "private, no-store");
      headers.delete("Set-Cookie");
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return reply("mail_unavailable", 503);
    }
  },
  async email(message, env): Promise<void> {
    const id = crypto.randomUUID();
    let forwarded = false;
    try {
      await message.forward(env.GMAIL_BACKUP_ADDRESS);
      forwarded = true;
    } catch {
      console.error(JSON.stringify({ event: "mail.gmail_forward_failed", id }));
    }
    if (message.rawSize > maxMailBytes) {
      console.error(JSON.stringify({ event: "mail.storage_size_limit", id }));
      if (!forwarded) throw new Error("mail_delivery_failed");
      return;
    }
    try {
      const response = await storage(env, "/mail/ingest", {
        method: "POST",
        body: message.raw,
        headers: {
          "Content-Type": "message/rfc822",
          "X-Mail-Delivery": id,
          "X-Mail-From": encodeURIComponent(message.from),
          "X-Mail-To": encodeURIComponent(message.to),
        },
      });
      if (!response.ok) throw new Error("storage_failed");
      await response.body?.cancel();
      console.log(JSON.stringify({ event: "mail.stored", id }));
    } catch {
      console.error(JSON.stringify({ event: "mail.storage_failed", id, gmailRetained: forwarded }));
      if (!forwarded) throw new Error("mail_delivery_failed");
    }
  },
  async scheduled(_event, env): Promise<void> {
    const response = await storage(env, "/mail/cleanup", { method: "POST" });
    if (!response.ok) throw new Error("mail_cleanup_failed");
    await response.body?.cancel();
  },
} satisfies ExportedHandler<Env>;
