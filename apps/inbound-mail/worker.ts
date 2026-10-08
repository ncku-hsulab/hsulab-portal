import { verifyMailRequest } from "../../packages/mail-auth.ts";
import { calculateJwkThumbprint } from "jose";

const maxMailBytes = 25 * 1024 * 1024;
const reply = (error: string, status: number) =>
  Response.json(
    { error },
    {
      status,
      headers: { "Cache-Control": "no-store" },
    },
  );

type StorageSettings = {
  origin: string;
  token: string;
  assertionKey: string;
};

const productionSettings = (env: Env): StorageSettings => ({
  origin: env.STORAGE_ORIGIN,
  token: env.STORAGE_TOKEN,
  assertionKey: env.ASSERTION_PUBLIC_JWK,
});

async function storage(settings: StorageSettings, path: string, options: RequestInit) {
  const response = await fetch(`${settings.origin}/api/v1/internal${path}`, {
    ...options,
    redirect: "manual",
    signal: AbortSignal.timeout(45_000),
    headers: { ...options.headers, Authorization: `Bearer ${settings.token}` },
  });
  if (response.status >= 300 && response.status < 400) {
    await response.body?.cancel();
    throw new Error("mail_storage_redirect");
  }
  return response;
}

function publicKey(value: string) {
  const key: unknown = JSON.parse(value);
  if (
    typeof key !== "object" ||
    key === null ||
    !("kty" in key) ||
    key.kty !== "EC" ||
    !("crv" in key) ||
    key.crv !== "P-256" ||
    !("x" in key) ||
    typeof key.x !== "string" ||
    !("y" in key) ||
    typeof key.y !== "string"
  )
    throw new Error("invalid_mail_key");
  return { kty: key.kty, crv: key.crv, x: key.x, y: key.y };
}

async function developmentStorage(env: Env, workerUrl: URL) {
  if (
    !env.DEVELOPMENT_STORAGE_ORIGIN ||
    !env.DEVELOPMENT_STORAGE_TOKEN ||
    !env.DEVELOPMENT_ASSERTION_PUBLIC_JWK ||
    env.DEVELOPMENT_STORAGE_TOKEN === env.STORAGE_TOKEN
  )
    return null;
  const origin = new URL(env.DEVELOPMENT_STORAGE_ORIGIN);
  const loopback = (host: string) => ["localhost", "127.0.0.1"].includes(host);
  if (
    origin.origin !== env.DEVELOPMENT_STORAGE_ORIGIN ||
    origin.origin === new URL(env.STORAGE_ORIGIN).origin ||
    (origin.protocol !== "https:" &&
      !(origin.protocol === "http:" && loopback(origin.hostname) && loopback(workerUrl.hostname)))
  )
    return null;
  if (
    (await calculateJwkThumbprint(publicKey(env.DEVELOPMENT_ASSERTION_PUBLIC_JWK))) ===
    (await calculateJwkThumbprint(publicKey(env.ASSERTION_PUBLIC_JWK)))
  )
    return null;
  return {
    origin: origin.origin,
    token: env.DEVELOPMENT_STORAGE_TOKEN,
    assertionKey: env.DEVELOPMENT_ASSERTION_PUBLIC_JWK,
  };
}

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/health")
      return Response.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    const development = url.pathname.startsWith("/development/");
    const path = development ? url.pathname.slice("/development".length) : url.pathname;
    if (
      !/^\/mail\/(mailboxes|messages(?:\/[a-f0-9-]{36}(?:\/(state|trash|restore|raw|attachments\/[a-f0-9-]{36}))?)?)$/.test(
        path,
      )
    )
      return reply("not_found", 404);
    let selected = productionSettings(env);
    if (development) {
      try {
        const configured = await developmentStorage(env, url);
        if (!configured) return reply("unavailable", 503);
        selected = configured;
      } catch {
        return reply("unavailable", 503);
      }
    }
    if (!selected.token || !selected.assertionKey) return reply("unavailable", 503);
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
        selected.assertionKey,
        token,
        request.method,
        path + url.search,
        body,
      );
      if (
        !(
          await env.READ_LIMIT.limit({
            key: `${development ? "development" : "production"}:${actor.id}`,
          })
        ).success
      )
        return reply("rate_limited", 429);
    } catch {
      return reply("unauthorized", 401);
    }
    try {
      const response = await storage(selected, path + url.search, {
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
    let storageStatus: number | null = null;
    try {
      const response = await storage(productionSettings(env), "/mail/ingest", {
        method: "POST",
        body: message.raw,
        headers: {
          "Content-Type": "message/rfc822",
          "X-Mail-Delivery": id,
          "X-Mail-From": encodeURIComponent(message.from),
          "X-Mail-To": encodeURIComponent(message.to),
        },
      });
      storageStatus = response.status;
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error("storage_failed");
      }
      await response.body?.cancel();
      console.log(JSON.stringify({ event: "mail.stored", id }));
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "mail.storage_failed",
          id,
          gmailRetained: forwarded,
          storageStatus,
          reason:
            error instanceof Error
              ? error.message === "mail_storage_redirect"
                ? "mail_storage_redirect"
                : error.name
              : "unknown",
        }),
      );
      if (!forwarded) throw new Error("mail_delivery_failed");
    }
  },
  async scheduled(_event, env): Promise<void> {
    const response = await storage(productionSettings(env), "/mail/cleanup", { method: "POST" });
    if (!response.ok) throw new Error("mail_cleanup_failed");
    await response.body?.cancel();
  },
} satisfies ExportedHandler<Env>;
