import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";

/**
 * The 5-minute access token for HsuLab Connect (design §4.3 P6): audience
 * `https://connect.hsulab.net`, obtained from Portal with the browser session. It is reused
 * until 60 s before it expires and kept in memory only. The token's `auth_time` is the Portal
 * session's last real verification, which Connect checks for the chain reset.
 */

/** The Connect API origin; development points it at a local mock (`VITE_CONNECT_ORIGIN`). */
export const CONNECT_ORIGIN: string =
  (import.meta.env?.VITE_CONNECT_ORIGIN as string | undefined) || "https://connect.hsulab.net";
/** The token audience (Portal's fixed resource allowlist). */
export const CONNECT_AUDIENCE: string =
  (import.meta.env?.VITE_CONNECT_AUDIENCE as string | undefined) || "https://connect.hsulab.net";

export type ConnectToken = { accessToken: string; expiresAt: number };

const REUSE_UNTIL_MS = 60_000;
const EXCHANGE_TIMEOUT_MS = 10_000;

/** The port the client and the live stream use; tests swap it. */
export type TokenSource = () => Promise<ConnectToken>;

type PortalConnectTokenRequest = components["schemas"]["ConnectTokenRequest"];

export const exchangePortalSession: TokenSource = async () => {
  // A Portal 401 here really means the Portal session ended, so Portal's own request() applies.
  const body: PortalConnectTokenRequest = { resource: CONNECT_AUDIENCE };
  // Every Connect call and the live stream share this one exchange (the cache's `inflight`), so
  // it must end: a stalled connection is given up after 10 s and the next call asks again.
  const data = parseAs(schemas.ConnectToken)(
    await request("/me/connect-token", {
      ...jsonBody("POST", body),
      // A token is not a change: cached pages stay as they are (this ran every few minutes
      // and dropped every page's cache, so going back showed skeletons again).
      invalidate: false,
      signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
    }),
  );
  return { accessToken: data.access_token, expiresAt: Date.parse(data.expires_at) };
};

export function createTokenCache(source: TokenSource, now: () => number = Date.now) {
  let held: ConnectToken | null = null;
  let inflight: Promise<ConnectToken> | null = null;
  return {
    async get(): Promise<ConnectToken> {
      if (held && held.expiresAt - now() > REUSE_UNTIL_MS) return held;
      inflight ??= source()
        .then((token) => (held = token))
        .finally(() => (inflight = null));
      return inflight;
    },
    /** After Connect refused the token: the next get() asks Portal for a new one. */
    invalidate(): void {
      held = null;
    },
    clear(): void {
      held = null;
      inflight = null;
    },
  };
}

let cache = createTokenCache(exchangePortalSession);

export const getConnectToken = () => cache.get();
export const invalidateConnectToken = () => cache.invalidate();

/** Tests and the dev mock only. */
export function setTokenSource(source: TokenSource) {
  cache = createTokenCache(source);
}
