import type { IncomingMessage } from "node:http";
import type Provider from "oidc-provider";
import type { Adapter, InteractionResults, KoaContextWithOIDC } from "oidc-provider";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { visitorAddress } from "../../lib/device.ts";
import { isActiveSession } from "../../lib/security.ts";
import { CLI_CLIENT_ID, CLI_SESSION_SECONDS, sanitizeDeviceName } from "./client.ts";
import { cliConfirmPage } from "./device-pages.ts";
import { createCliSession } from "./session.ts";

type Interaction = Awaited<ReturnType<Provider["interactionDetails"]>>;
type BrowserSession = Parameters<typeof createCliSession>[1];

export class CliInteractionError extends Error {}

/**
 * Whether the CLI asked for a re-verification (`max_age=0`, which oidc-provider turns into
 * `prompt=login`): browser flow from the request, device flow from its device code.
 */
export async function cliStepUpRequested(provider: Provider, details: Interaction) {
  if (typeof details.deviceCode === "string") {
    const code = await provider.DeviceCode.find(details.deviceCode);
    return (code?.deviceInfo as { stepUp?: unknown } | undefined)?.stepUp === true;
  }
  const prompt = details.params.prompt;
  return typeof prompt === "string" && prompt.split(" ").includes("login");
}

/**
 * Completes a CLI sign-in approved by the browser's central session: a new CLI session (never
 * the browser's own), a fresh grant bound to it, and the login + consent results. Earlier CLI
 * grants of this person stay untouched, so signing in on a second machine does not sign out
 * the first.
 */
export async function approveCliInteraction(
  deps: { provider: Provider; db: Db; config: Config; bindings: Adapter },
  req: IncomingMessage,
  details: Interaction,
  session: BrowserSession,
): Promise<InteractionResults> {
  const { provider, db, config, bindings } = deps;
  let device: { name: unknown; ipAddress: string | null; flow: "browser" | "device" };
  if (typeof details.deviceCode === "string") {
    const code = await provider.DeviceCode.find(details.deviceCode);
    if (!code || code.clientId !== CLI_CLIENT_ID)
      throw new CliInteractionError("device code unavailable");
    const info = (code.deviceInfo ?? {}) as { ip?: unknown; name?: unknown };
    device = {
      name: info.name,
      ipAddress: typeof info.ip === "string" ? info.ip : null,
      flow: "device",
    };
  } else {
    device = {
      name: details.params.device_name,
      ipAddress: browserAddress(req, config),
      flow: "browser",
    };
  }
  const sessionId = await createCliSession(db, session, device);
  const grant = new provider.Grant({ accountId: session.userId, clientId: CLI_CLIENT_ID });
  grant.addOIDCScope(typeof details.params.scope === "string" ? details.params.scope : "openid");
  const grantId = await grant.save();
  await bindings.upsert(grantId, { grantId, sessionId, cli: true }, CLI_SESSION_SECONDS);
  return {
    login: {
      accountId: session.userId,
      amr: [session.authMethod.toLowerCase()],
      ts: Math.floor(session.verifiedAt.getTime() / 1000),
      remember: false,
    },
    consent: { grantId },
  };
}

/**
 * Login-prompt check for the CLI: every new authorization request goes through the interaction
 * (so each sign-in gets its own session); the resumed request after it is accepted only when
 * its fresh grant is bound to an active CLI session of the same person.
 */
export async function cliLoginRequired(
  ctx: KoaContextWithOIDC,
  db: Db,
  bindings: Pick<Adapter, "find">,
): Promise<boolean> {
  const accountId = ctx.oidc.session?.accountId;
  const grantId = ctx.oidc.result?.consent?.grantId;
  if (!accountId || typeof grantId !== "string") return true;
  const binding = await bindings.find(grantId);
  if (binding?.cli !== true || typeof binding.sessionId !== "string") return true;
  const session = await db.session.findUnique({
    where: { id: binding.sessionId },
    select: {
      userId: true,
      revokedAt: true,
      expiresAt: true,
      recoveryOnly: true,
      user: { select: { status: true, mfaRecoveryRequired: true } },
    },
  });
  return !(isActiveSession(session) && session.userId === accountId);
}

/** The browser's address: the socket, or the verified forwarded hop from a trusted proxy. */
function browserAddress(req: IncomingMessage, config: Config): string | null {
  return visitorAddress(
    req.socket.remoteAddress,
    (name) => {
      const value = req.headers[name];
      return typeof value === "string" ? value : undefined;
    },
    config.TRUST_PROXY,
    config.TRUSTED_PROXY_IPS,
  );
}

/**
 * The browser (loopback) flow's 核准 HsuLab CLI？ page, posting `decision` back to the
 * interaction. Its CSP also admits the redirect that follows the POST: the registered loopback
 * callback oidc-provider has already validated for this request.
 */
export function cliBrowserConfirmation(
  req: IncomingMessage,
  config: Config,
  details: Interaction,
  path: string,
  username: string,
  stepUp: boolean,
): { html: string; csp: string } {
  const redirect = details.params.redirect_uri;
  const callbackOrigin = typeof redirect === "string" ? new URL(redirect).origin : "";
  return {
    html: cliConfirmPage({
      action: path,
      approve: { decision: "approve" },
      stepUp,
      deny: { decision: "deny" },
      deviceName: sanitizeDeviceName(details.params.device_name),
      ipAddress: browserAddress(req, config),
      requestedAt: typeof details.iat === "number" ? new Date(details.iat * 1000) : null,
      username,
    }),
    csp: `default-src 'none'; style-src 'unsafe-inline'; form-action 'self' ${callbackOrigin}; base-uri 'none'; frame-ancestors 'none'`.replace(
      "'self' ;",
      "'self';",
    ),
  };
}

/** The `decision` field of a small urlencoded form post, or null. */
export async function readDecision(req: IncomingMessage): Promise<string | null> {
  let body = "";
  for await (const chunk of req) {
    body += String(chunk);
    if (body.length > 1024) return null;
  }
  return new URLSearchParams(body).get("decision");
}
