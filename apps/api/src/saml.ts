import { createHash } from "node:crypto";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import { inflateRawSync } from "node:zlib";
import * as saml from "samlify";
import { z } from "zod";
import type { Config } from "./config.ts";
import type { Db } from "./db.ts";
import { sessionCookieName, sessionDigest } from "./security.ts";
import { validateSamlXml } from "./saml-validator.ts";

const spSchema = z
  .array(
    z.object({
      slug: z.string().regex(/^[a-z][a-z0-9-]{2,63}$/),
      metadata: z.string().min(100).max(100_000),
      encrypted: z.boolean().default(false),
    }),
  )
  .min(1);

function required(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name} is required when SAML is enabled`);
  return value;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function page(res: ServerResponse, status: number, html: string, formOrigin = "'self'"): void {
  res.writeHead(status, {
    "content-type": "text/html; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    "content-security-policy": `default-src 'none'; style-src 'unsafe-inline'; form-action ${formOrigin}; base-uri 'none'; frame-ancestors 'none'`,
  });
  res.end(html);
}

function cookie(req: IncomingMessage, name: string): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, value] = part.trim().split("=");
    if (key === name) return value;
  }
  return undefined;
}

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

type SpEntry = z.infer<typeof spSchema>[number];

function signedQuery(rawSearch: string): { query: Record<string, string>; octetString: string } {
  const parts = rawSearch.replace(/^\?/, "").split("&");
  const fields = new Map<string, string>();
  for (const part of parts) {
    const separator = part.indexOf("=");
    if (separator < 1) throw new Error("Invalid SAML query field");
    const rawKey = part.slice(0, separator);
    const key = decodeURIComponent(rawKey.replaceAll("+", " "));
    if (["SAMLRequest", "RelayState", "SigAlg", "Signature"].includes(key)) {
      if (rawKey !== key) throw new Error("Encoded SAML query key");
      if (fields.has(key)) throw new Error("Duplicate SAML query field");
      fields.set(key, part);
    }
  }
  if (!fields.has("SAMLRequest") || !fields.has("SigAlg") || !fields.has("Signature"))
    throw new Error("Incomplete SAML signature");
  const octetString = [fields.get("SAMLRequest"), fields.get("RelayState"), fields.get("SigAlg")]
    .filter((value): value is string => Boolean(value))
    .join("&");
  return { query: Object.fromEntries(new URLSearchParams(rawSearch)), octetString };
}

export function createSamlServer(config: Config, db: Db) {
  const issuer = new URL(required(config.SAML_ISSUER, "SAML_ISSUER"));
  if (issuer.pathname !== "/" || issuer.search || issuer.hash)
    throw new Error("SAML issuer must be an origin without a path");
  if (issuer.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(issuer.hostname))
    throw new Error("SAML issuer requires HTTPS");
  const privateKey = required(config.SAML_PRIVATE_KEY_PEM, "SAML_PRIVATE_KEY_PEM").replaceAll(
    "\\n",
    "\n",
  );
  const signingCert = required(config.SAML_SIGNING_CERT_PEM, "SAML_SIGNING_CERT_PEM").replaceAll(
    "\\n",
    "\n",
  );
  const entries = spSchema.parse(JSON.parse(required(config.SAML_SP_JSON, "SAML_SP_JSON")));
  if (new Set(entries.map((entry) => entry.slug)).size !== entries.length)
    throw new Error("Duplicate SAML SP slug");
  saml.setSchemaValidator({ validate: validateSamlXml });
  const providers = new Map<
    string,
    {
      entry: SpEntry;
      idp: ReturnType<typeof saml.IdentityProvider>;
      sp: ReturnType<typeof saml.ServiceProvider>;
    }
  >();
  for (const entry of entries) {
    const sso = `${issuer.origin}/sso/${entry.slug}`;
    const idp = saml.IdentityProvider({
      entityID: `${issuer.origin}/metadata`,
      privateKey,
      signingCert,
      wantAuthnRequestsSigned: true,
      isAssertionEncrypted: entry.encrypted,
      nameIDFormat: ["urn:oasis:names:tc:SAML:2.0:nameid-format:persistent"],
      singleSignOnService: [
        { Binding: "urn:oasis:names:tc:SAML:2.0:bindings:HTTP-Redirect", Location: sso },
      ],
      requestSignatureAlgorithm: "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256",
    });
    const sp = saml.ServiceProvider({
      metadata: entry.metadata,
      wantAssertionsSigned: true,
      wantMessageSigned: true,
    });
    if (!sp.entityMeta.isAuthnRequestSigned())
      throw new Error(`SAML SP ${entry.slug} must sign AuthnRequests`);
    if (typeof sp.entityMeta.getAssertionConsumerService("post") !== "string")
      throw new Error(`SAML SP ${entry.slug} needs exactly one POST ACS`);
    providers.set(entry.slug, { entry, idp, sp });
  }

  async function authenticated(req: IncomingMessage) {
    const token = cookie(req, sessionCookieName(config.PUBLIC_ORIGIN));
    if (!token) return null;
    const session = await db.session.findUnique({
      where: { tokenHash: sessionDigest(token) },
      include: { user: { include: { roles: { include: { role: true } } } } },
    });
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= new Date() ||
      session.user.status !== "ACTIVE"
    )
      return null;
    return session;
  }

  async function validateRequest(
    rawSearch: string,
    idp: ReturnType<typeof saml.IdentityProvider>,
    sp: ReturnType<typeof saml.ServiceProvider>,
    destination: string,
  ) {
    const { query, octetString } = signedQuery(rawSearch);
    const compressed = Buffer.from(query.SAMLRequest ?? "", "base64");
    if (compressed.length === 0 || compressed.length > 16_384)
      throw new Error("Invalid request size");
    const xml = inflateRawSync(compressed, { maxOutputLength: 65_536 }).toString("utf8");
    if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("XML entities are not permitted");
    const parsed = await idp.parseLoginRequest(sp, "redirect", { query, octetString });
    const request = parsed.extract.request;
    const requestId = single(request?.id);
    const issued = single(request?.issueInstant);
    const requestedDestination = single(request?.destination);
    const acs = single(request?.assertionConsumerServiceURL);
    if (
      !requestId ||
      !issued ||
      requestedDestination !== destination ||
      !/^_[A-Za-z0-9_-]{8,}$/.test(requestId)
    )
      throw new Error("Invalid SAML request fields");
    if (parsed.extract.issuer !== sp.entityMeta.getEntityID())
      throw new Error("Invalid SAML issuer");
    if (Math.abs(Date.now() - Date.parse(issued)) > 300_000)
      throw new Error("Expired SAML request");
    if (acs && acs !== sp.entityMeta.getAssertionConsumerService("post"))
      throw new Error("Unregistered ACS");
    if (parsed.sigAlg !== "http://www.w3.org/2001/04/xmldsig-more#rsa-sha256")
      throw new Error("Unsupported SAML signature algorithm");
    return { parsed, requestId };
  }

  return createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", issuer.origin);
      const metadataMatch = /^\/metadata\/([a-z][a-z0-9-]{2,63})$/.exec(url.pathname);
      if (req.method === "GET" && metadataMatch) {
        const item = providers.get(metadataMatch[1] ?? "");
        if (!item) return page(res, 404, "Unknown SP");
        res.writeHead(200, {
          "content-type": "application/samlmetadata+xml; charset=utf-8",
          "cache-control": "public, max-age=300",
          "x-content-type-options": "nosniff",
        });
        return res.end(item.idp.getMetadata());
      }
      const match = /^\/sso\/([a-z][a-z0-9-]{2,63})$/.exec(url.pathname);
      if (!match) return page(res, 404, "Not found");
      const slug = match[1] ?? "";
      const item = providers.get(slug);
      if (!item) return page(res, 404, "Unknown SP");
      const app = await db.application.findUnique({
        where: { slug },
        include: { roles: { include: { role: true } } },
      });
      if (!app || !app.enabled || app.type !== "SAML")
        return page(res, 403, "Application unavailable");
      let rawSearch: string;
      let requestId: string;
      let relayState: string | undefined;
      if (req.method === "GET") {
        const payload = url.searchParams.get("SAMLRequest");
        if (!payload || url.search.length > 20_000) return page(res, 400, "Invalid request");
        relayState = url.searchParams.get("RelayState") ?? undefined;
        if (relayState && Buffer.byteLength(relayState) > 80)
          return page(res, 400, "RelayState too long");
        rawSearch = url.search;
        const checked = await validateRequest(
          rawSearch,
          item.idp,
          item.sp,
          `${issuer.origin}${url.pathname}`,
        );
        requestId = checked.requestId;
        const requestHash = createHash("sha256").update(rawSearch).digest("hex");
        const existing = await db.samlRequest.findUnique({ where: { requestId } });
        if (
          existing &&
          (existing.requestHash !== requestHash || existing.spSlug !== slug || existing.consumedAt)
        )
          return page(res, 400, "Replayed request");
        if (!existing)
          await db.samlRequest.create({
            data: {
              requestId,
              spSlug: slug,
              requestHash,
              requestQuery: rawSearch,
              relayState: relayState ?? null,
              expiresAt: new Date(Date.now() + 300_000),
            },
          });
      } else if (req.method === "POST") {
        if (req.headers.origin !== issuer.origin) return page(res, 403, "Invalid origin");
        requestId = url.searchParams.get("requestId") ?? "";
        const row = await db.samlRequest.findUnique({ where: { requestId } });
        if (!row || row.spSlug !== slug || row.consumedAt || row.expiresAt <= new Date())
          return page(res, 400, "Expired request");
        rawSearch = row.requestQuery;
        relayState = row.relayState ?? undefined;
      } else return page(res, 405, "Method not allowed");
      const session = await authenticated(req);
      if (!session) {
        const returnTo = `${issuer.origin}${req.url ?? "/"}`;
        res.writeHead(303, {
          location: `${config.PUBLIC_ORIGIN}/login?returnTo=${encodeURIComponent(returnTo)}`,
          "cache-control": "no-store",
        });
        return res.end();
      }
      const roles = new Set(session.user.roles.map((role) => role.role.key));
      if (!app.roles.some((rule) => roles.has(rule.role.key)))
        return page(res, 403, "Application access denied");
      if (req.method === "GET") {
        return page(
          res,
          200,
          `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>HsuLab SSO</title><style>body{font:16px system-ui;max-width:36rem;margin:15vh auto;padding:2rem;background:#f7f8f3;color:#172016}button{padding:.8rem 1.5rem;border:0;border-radius:2rem;background:#ceef67;font:inherit}</style><h1>繼續前往 ${escapeHtml(app.name)}</h1><p>以 HsuLab 帳號登入此應用。</p><form method="post" action="/sso/${slug}?requestId=${encodeURIComponent(requestId)}"><button>繼續</button></form></html>`,
        );
      }
      const checked = await validateRequest(
        rawSearch,
        item.idp,
        item.sp,
        `${issuer.origin}/sso/${slug}`,
      );
      if (checked.requestId !== requestId) return page(res, 400, "Mismatched request");
      const response = await item.idp.createLoginResponse(
        item.sp,
        { extract: checked.parsed.extract },
        "post",
        { email: session.userId },
        relayState ? { relayState } : {},
      );
      const consumed = await db.samlRequest.updateMany({
        where: { requestId, consumedAt: null, expiresAt: { gt: new Date() } },
        data: { consumedAt: new Date() },
      });
      if (consumed.count !== 1) return page(res, 400, "Replayed request");
      const acs = item.sp.entityMeta.getAssertionConsumerService("post");
      if (typeof acs !== "string") return page(res, 500, "Invalid SP configuration");
      await db.auditEvent.create({
        data: {
          actorId: session.userId,
          action: "auth.saml",
          targetType: "application",
          targetId: app.id,
          outcome: "success",
        },
      });
      return page(
        res,
        200,
        `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><title>繼續登入</title><form method="post" action="${escapeHtml(acs)}"><input type="hidden" name="SAMLResponse" value="${escapeHtml(response.context)}">${relayState ? `<input type="hidden" name="RelayState" value="${escapeHtml(relayState)}">` : ""}<button>繼續前往 ${escapeHtml(app.name)}</button></form></html>`,
        new URL(acs).origin,
      );
    } catch {
      return page(res, 400, "Invalid or expired SAML request");
    }
  });
}
