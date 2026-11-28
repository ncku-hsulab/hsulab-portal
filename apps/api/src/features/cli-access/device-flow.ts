import { isSameOriginPost } from "../../idp/same-origin.ts";
import type { IncomingMessage } from "node:http";
import type Provider from "oidc-provider";
import type { Configuration, KoaContextWithOIDC } from "oidc-provider";
import type { Config } from "../../lib/config.ts";
import type { Db } from "../../lib/db.ts";
import { createRateLimiter, sourceKey } from "../../lib/rate-limit.ts";
import {
  cookieFromHeader,
  isActiveSession,
  isRecentSignIn,
  sessionCookieName,
  sessionDigest,
} from "../../lib/security.ts";
import { CLI_CLIENT_ID, CLI_POLL_INTERVAL_SECONDS, sanitizeDeviceName } from "./client.ts";
import {
  DEVICE_PAGE_CSP,
  cliConfirmPage,
  deviceInputPage,
  deviceResultPage,
} from "./device-pages.ts";

/** oidc-provider's verification page; also where Portal login returns to. */
export const DEVICE_VERIFICATION_PATH = "/device";
const USER_CODE = /^[A-Za-z0-9 -]{1,16}$/;
const INVALID_CODE = "代碼無效或已使用，請確認後重新輸入。";

type DeviceInfo = { ip?: unknown; name?: unknown; requestedAt?: unknown; stepUp?: unknown };

/** The signed-in central session behind this browser request, if it may approve a sign-in. */
async function approver(db: Db, config: Config, req: IncomingMessage) {
  const token = cookieFromHeader(req.headers.cookie, sessionCookieName(config.PUBLIC_ORIGIN));
  if (!token) return null;
  const session = await db.session.findUnique({
    where: { tokenHash: sessionDigest(token) },
    include: { user: true },
  });
  return isActiveSession(session) ? session : null;
}

function render(
  ctx: Pick<KoaContextWithOIDC, "status" | "type" | "set" | "body">,
  html: string,
  status = 200,
) {
  ctx.status = status;
  ctx.type = "html";
  ctx.set("Cache-Control", "no-store");
  ctx.set("Content-Security-Policy", DEVICE_PAGE_CSP);
  ctx.body = html;
}

/** The anti-forgery value and action of oidc-provider's own form, reused by our markup. */
function formParts(form: string) {
  return {
    action: /action="([^"]+)"/.exec(form)?.[1] ?? DEVICE_VERIFICATION_PATH,
    xsrf: /name="xsrf" value="([^"]+)"/.exec(form)?.[1] ?? "",
  };
}

function loginRedirect(config: Config, issuer: string, userCode?: string, page = "login") {
  const target = new URL(DEVICE_VERIFICATION_PATH, issuer);
  if (userCode) target.searchParams.set("user_code", userCode);
  return `${config.PUBLIC_ORIGIN}/${page}?returnTo=${encodeURIComponent(target.href)}`;
}

/** `features.deviceFlow` for the CLI: RFC 8628 with server-rendered Traditional Chinese pages. */
export function cliDeviceFlow(
  config: Config,
  db: Db,
  issuer: string,
): NonNullable<NonNullable<Configuration["features"]>["deviceFlow"]> {
  return {
    enabled: true,
    charset: "base-20",
    mask: "****-****",
    deviceInfo: (ctx) => ({
      ip: ctx.ip,
      name: sanitizeDeviceName(ctx.oidc.params?.device_name),
      requestedAt: Date.now(),
      // `max_age=0` (re-verification): oidc-provider turns it into a login prompt.
      stepUp: ctx.oidc.prompts.has("login"),
    }),
    userCodeInputSource: (ctx, form, _out, err) => {
      const { action, xsrf } = formParts(form);
      if (!err) {
        const prefill = ctx.state.hsulabUserCode;
        return render(
          ctx,
          deviceInputPage({
            action,
            xsrf,
            userCode: typeof prefill === "string" ? prefill : undefined,
          }),
        );
      }
      if (err.name === "AbortedError") return render(ctx, deviceResultPage("denied"));
      if (err.name === "ExpiredError") return render(ctx, deviceResultPage("expired"), 400);
      if (["NotFoundError", "AlreadyUsedError", "NoCodeError"].includes(err.name))
        return render(ctx, deviceInputPage({ action, xsrf, error: INVALID_CODE }), 400);
      return render(ctx, deviceResultPage("failed"), 400);
    },
    userCodeConfirmSource: async (ctx, form, client, deviceInfo, userCode) => {
      if (client.clientId !== CLI_CLIENT_ID) return render(ctx, deviceResultPage("failed"), 400);
      const session = await approver(db, config, ctx.req);
      if (!session) {
        ctx.status = 303;
        ctx.redirect(loginRedirect(config, issuer, userCode));
        return;
      }
      const info = deviceInfo as DeviceInfo;
      // A re-verification needs a browser verified within the last five minutes first.
      if (info.stepUp === true && !isRecentSignIn(session.verifiedAt)) {
        ctx.status = 303;
        ctx.redirect(loginRedirect(config, issuer, userCode, "reauth"));
        return;
      }
      const { action, xsrf } = formParts(form);
      render(
        ctx,
        cliConfirmPage({
          action,
          approve: { xsrf, user_code: userCode, confirm: "yes" },
          deny: { xsrf, user_code: userCode, abort: "yes" },
          userCode,
          stepUp: info.stepUp === true,
          deviceName: sanitizeDeviceName(info.name),
          ipAddress: typeof info.ip === "string" ? info.ip : null,
          requestedAt: typeof info.requestedAt === "number" ? new Date(info.requestedAt) : null,
          username: session.user.username,
        }),
      );
    },
    successSource: (ctx) => render(ctx, deviceResultPage("success")),
  };
}

/**
 * Wraps the verification page: requires a Portal sign-in before showing it, keeps the prefilled
 * code out of oidc-provider's auto-submitting form, admits only same-origin form posts and
 * limits code entry per address and per browser session.
 */
export function useCliDeviceFlow(provider: Provider, config: Config, db: Db, issuer: string) {
  const perAddress = createRateLimiter(10, 60_000);
  const perSession = createRateLimiter(10, 60_000);
  provider.on("device_authorization.success", (_ctx, body: Record<string, unknown>) => {
    body.interval = CLI_POLL_INTERVAL_SECONDS;
  });
  provider.use(async (ctx, next) => {
    if (ctx.path !== DEVICE_VERIFICATION_PATH) return next();
    if (ctx.method === "GET") {
      const raw = ctx.query.user_code;
      const userCode = typeof raw === "string" && USER_CODE.test(raw) ? raw : undefined;
      if (raw !== undefined) ctx.querystring = "";
      if (!(await approver(db, config, ctx.req))) {
        ctx.status = 303;
        ctx.set("Cache-Control", "no-store");
        ctx.redirect(loginRedirect(config, issuer, userCode));
        return;
      }
      ctx.state.hsulabUserCode = userCode;
      return next();
    }
    if (ctx.method === "POST") {
      if (!isSameOriginPost(ctx.req.headers, new URL(issuer).origin))
        return render(ctx, deviceResultPage("failed"), 403);
      // Codes are looked up only for a signed-in person, so nobody can probe them anonymously.
      const session = await approver(db, config, ctx.req);
      if (!session) {
        ctx.status = 303;
        ctx.redirect(loginRedirect(config, issuer));
        return;
      }
      if (perAddress(sourceKey(ctx.ip || null)) || perSession(session.id)) {
        ctx.set("Retry-After", "60");
        return render(ctx, deviceResultPage("limited"), 429);
      }
    }
    return next();
  });
}
