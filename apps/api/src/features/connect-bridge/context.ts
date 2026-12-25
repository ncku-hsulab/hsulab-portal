import { z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { ChangeSource } from "../../lib/change-listener.ts";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import {
  authenticateBridge,
  AuthFailureLog,
  type BridgeCaller,
  type BridgeScope,
} from "./credentials.ts";
import { ConnectKeys } from "./keys.ts";
import { memberKeys, type MemberKeys } from "./member-keys.ts";

/** What every connect-bridge route shares. `keys` is null while CONNECT_SEALING_KEY is unset. */
export type BridgeDeps = {
  db: Db;
  config: Config;
  keys: ConnectKeys | null;
  /** The keys that add a member's Passkey to the member's chain. */
  memberKeys: MemberKeys;
  failures: AuthFailureLog;
  /** Wakes P1 long polls when the directory generation moves (the gateway channel). */
  changes?: ChangeSource | undefined;
};

export function bridgeDeps(db: Db, config: Config, changes?: ChangeSource): BridgeDeps {
  return {
    db,
    config,
    keys: config.CONNECT_SEALING_KEY ? new ConnectKeys(db, config.CONNECT_SEALING_KEY) : null,
    memberKeys: memberKeys(config),
    failures: new AuthFailureLog(db),
    changes,
  };
}

export const bridgeErrorSchema = z.object({ error: z.string() }).openapi("ConnectBridgeError");
export const bridgeRateLimitedSchema = z
  .object({ error: z.literal("rate_limited"), retryAfter: z.number().int() })
  .openapi("ConnectBridgeRateLimited");

export const bridgeSecurity = [{ connectBridge: [] }];

/** 503 while the bridge is off, 401/403 for anything but an active credential with `scope`. */
export async function bridgeCaller(
  deps: BridgeDeps,
  c: Context,
  scope: BridgeScope,
): Promise<{ caller: BridgeCaller; keys: ConnectKeys } | { response: Response }> {
  c.header("Cache-Control", "no-store");
  if (!deps.keys) return { response: c.json({ error: "connect_bridge_not_configured" }, 503) };
  const result = await authenticateBridge(deps.db, c, scope, deps.failures);
  if (!result.ok) {
    if (result.status === 401) c.header("WWW-Authenticate", 'Bearer error="invalid_token"');
    return { response: c.json({ error: result.error }, result.status) };
  }
  return { caller: result.caller, keys: deps.keys };
}

export function rateLimited(c: Context, retryAfterSeconds: number): Response {
  c.header("Retry-After", String(retryAfterSeconds));
  return c.json({ error: "rate_limited" as const, retryAfter: retryAfterSeconds }, 429);
}
