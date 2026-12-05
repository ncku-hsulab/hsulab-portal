import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { bearerToken, type RouteContext } from "../../http/context.ts";
import type { EventHub, EventSink } from "../../lib/realtime/hub.ts";

/** A `Last-Event-ID` (header, or `lastEventId` for clients that cannot set headers). */
function lastEventId(c: Context): bigint | null {
  const raw = c.req.header("last-event-id") ?? c.req.query("lastEventId");
  return raw && /^\d{1,18}$/.test(raw) ? BigInt(raw) : null;
}

/**
 * `GET /api/v1/events`: the signed-in person's realtime events as Server-Sent Events (see
 * docs/REALTIME.md). Browser sessions only, same origin; the hub filters every event for the
 * viewer, resumes after `Last-Event-ID` and keeps the connection alive.
 */
export function registerRealtimeRoutes(
  { app, origin, authenticateRequest }: RouteContext,
  hub: EventHub | null,
): void {
  app.get("/api/v1/events", async (c) => {
    // A browser stream: the session cookie only, never a CLI token.
    if (bearerToken(c) !== null) return c.json({ error: "bearer_not_allowed" }, 401);
    const site = c.req.header("sec-fetch-site");
    const requestOrigin = c.req.header("origin");
    if ((site && site !== "same-origin") || (requestOrigin && requestOrigin !== origin))
      return c.json({ error: "invalid_origin" }, 403);
    const auth = await authenticateRequest(c);
    if (!auth) return c.json({ error: "unauthorized" }, 401);
    if (!hub) return c.json({ error: "realtime_unavailable" }, 503);
    const viewer = { userId: auth.user.id, sessionId: auth.sessionId, roles: auth.roles };
    const resumeAfter = lastEventId(c);
    // Proxies in front (nginx-style) must not buffer the stream.
    c.header("X-Accel-Buffering", "no");
    return streamSSE(c, async (stream) => {
      let finish: () => void = () => undefined;
      const ended = new Promise<void>((resolve) => {
        finish = resolve;
      });
      stream.onAbort(() => finish());
      // Frames go out in order; closing waits for those already sent (e.g. `replaced`).
      let writes: Promise<unknown> = Promise.resolve();
      const sink: EventSink = {
        send(frame) {
          if (stream.aborted || stream.closed) throw new Error("stream closed");
          writes = writes
            .then(async () => {
              if ("comment" in frame) await stream.write(`: ${frame.comment}\n\n`);
              else
                await stream.writeSSE({
                  ...("id" in frame ? { id: frame.id } : {}),
                  event: frame.event,
                  data: frame.data,
                });
            })
            .then(
              () => undefined,
              () => finish(),
            );
        },
        close: () => void writes.then(() => finish()),
      };
      // Reconnect after 3 s unless the client backs off further on its own.
      await stream.write("retry: 3000\n\n");
      const end = await hub.connect(viewer, sink, resumeAfter);
      await ended;
      end();
    });
  });
}
