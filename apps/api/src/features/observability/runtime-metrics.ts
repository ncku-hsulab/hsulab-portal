import type { Provider } from "oidc-provider";
import type { Mailer } from "../../lib/mail.ts";
import { MailFailure } from "../../lib/mail.ts";
import { metrics } from "../../lib/metrics.ts";
import type { NotificationBus } from "../../lib/realtime/bus.ts";
import type { EventHub } from "../../lib/realtime/hub.ts";

/**
 * Metrics read from objects that already exist (the LISTEN bus, the realtime hub, the mailer,
 * the OIDC provider): wired in from outside, so those modules stay free of metrics code.
 */

const notifications = metrics.counter(
  "hsulab_portal_notify_messages_total",
  "Postgres NOTIFY messages received by this replica's LISTEN connection, by channel.",
  ["channel"],
);
const listenChanges = metrics.counter(
  "hsulab_portal_notify_connection_changes_total",
  "LISTEN connection changes (up: connected, down: lost); repeated downs mean reconnect loops.",
  ["state"],
);
const listening = metrics.gauge(
  "hsulab_portal_notify_listening",
  "1 while this replica's LISTEN connection is up (0: falling back to polling).",
);

/** Counts what arrives on the bus; the bus keeps working the same whether or not this runs. */
export function observeBus(bus: NotificationBus, channels: readonly string[]): void {
  for (const channel of channels) bus.subscribe(channel, () => notifications.inc({ channel }));
  bus.onConnectionChange((up) => listenChanges.inc({ state: up ? "up" : "down" }));
  listening.collect = () => [[undefined, bus.listening ? 1 : 0]];
}

const subscribers = metrics.gauge(
  "hsulab_portal_realtime_subscribers",
  "Realtime event streams (Server-Sent Events) open on this replica.",
);
const delivered = metrics.counter(
  "hsulab_portal_realtime_events_delivered_total",
  "Realtime events handed to open streams on this replica.",
);
const drains = metrics.counter(
  "hsulab_portal_realtime_reads_total",
  "Event reads the hub ran (one per wake-up, however many streams are open).",
);

export function observeHub(hub: EventHub): void {
  subscribers.collect = () => [[undefined, hub.size]];
  delivered.collect = () => [[undefined, hub.stats.delivered]];
  drains.collect = () => [[undefined, hub.stats.drains]];
}

const mail = metrics.counter(
  "hsulab_portal_mail_total",
  "Mail handed to the provider, by kind (code, notice) and result (sent, rejected, limited, unknown).",
  ["kind", "result"],
);
// At 0 from the start, so a restart's first failed mail still counts in increase().
for (const kind of ["code", "notice"])
  for (const result of ["sent", "rejected", "limited", "unknown"]) mail.inc({ kind, result }, 0);

const mailResult = (error: unknown) =>
  error instanceof MailFailure && /^(rejected|limited|unknown)$/.test(error.kind)
    ? error.kind
    : "unknown";

/** The same mailer, counting each send's outcome. */
export function observeMailer(mailer: Mailer): Mailer {
  const counted =
    <A extends unknown[]>(kind: string, send: (...args: A) => Promise<void>) =>
    async (...args: A) => {
      try {
        await send(...args);
        mail.inc({ kind, result: "sent" });
      } catch (error) {
        mail.inc({ kind, result: mailResult(error) });
        throw error;
      }
    };
  return {
    sendCode: counted("code", (to: string, code: string) => mailer.sendCode(to, code)),
    sendNotice: counted("notice", (to: string, subject: string, text: string) =>
      mailer.sendNotice(to, subject, text),
    ),
  };
}

const oidcTokens = metrics.counter(
  "hsulab_portal_oidc_tokens_total",
  "Tokens and codes the OIDC provider issued, by kind and client.",
  ["kind", "client"],
);
const oidcGrants = metrics.counter(
  "hsulab_portal_oidc_grants_total",
  "Token endpoint requests by client and result (success, error).",
  ["client", "result"],
);
const oidcErrors = metrics.counter(
  "hsulab_portal_oidc_errors_total",
  "OIDC errors by endpoint, OAuth error code and client (unknown when the client did not resolve).",
  ["endpoint", "error", "client"],
);

type Ctx = { oidc?: { client?: { clientId?: string } } } | undefined;
const clientOf = (ctx: Ctx) => ctx?.oidc?.client?.clientId ?? "unknown";
/** OAuth error codes are short snake_case words; anything else is folded. */
const errorCode = (error: unknown) => {
  const code = (error as { error?: unknown } | null)?.error;
  return typeof code === "string" && /^[a-z_]{1,40}$/.test(code) ? code : "other";
};

const TOKEN_KINDS = [
  "access_token",
  "refresh_token",
  "authorization_code",
  "client_credentials",
  "device_code",
] as const;
const ERROR_EVENTS = [
  "authorization",
  "grant",
  "userinfo",
  "introspection",
  "revocation",
  "end_session",
  "backchannel",
  "jwks",
  "discovery",
] as const;

/** Listens to oidc-provider's events: issued tokens, token requests and every error. */
export function observeOidc(provider: Provider): void {
  const on = provider.on.bind(provider) as (
    event: string,
    listener: (...args: never[]) => void,
  ) => void;
  for (const kind of TOKEN_KINDS) {
    const count = (token: { clientId?: string }) =>
      oidcTokens.inc({ kind, client: token?.clientId ?? "unknown" });
    on(`${kind}.saved`, count);
    on(`${kind}.issued`, count);
  }
  on("grant.success", (ctx: Ctx) => oidcGrants.inc({ client: clientOf(ctx), result: "success" }));
  on("grant.error", (ctx: Ctx) => oidcGrants.inc({ client: clientOf(ctx), result: "error" }));
  for (const endpoint of ERROR_EVENTS)
    on(`${endpoint}.error`, (ctx: Ctx, error: unknown) =>
      oidcErrors.inc({ endpoint, error: errorCode(error), client: clientOf(ctx) }),
    );
  on("server_error", (ctx: Ctx) =>
    oidcErrors.inc({ endpoint: "server", error: "server_error", client: clientOf(ctx) }),
  );
}
