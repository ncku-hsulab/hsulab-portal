import { request } from "node:https";
import { z } from "zod";
import type { Config } from "../../lib/config.ts";

export class NasError extends Error {}
export type DsmSession = { sid: string; synotoken?: string | undefined };
export const nasConfigured = (config: Config) => Boolean(config.NAS_API_ORIGIN);
const responseSchema = z.object({
  success: z.boolean(),
  data: z.unknown().optional(),
  error: z.object({ code: z.number() }).optional(),
});

/** DSM Core APIs are versioned installed interfaces, not a general-purpose proxy. */
export async function dsmRequest(
  config: Config,
  api: string,
  method: string,
  params: Record<string, unknown> = {},
  session?: DsmSession,
): Promise<unknown> {
  if (!nasConfigured(config)) throw new NasError("nas_not_configured");
  const form = new URLSearchParams({ api, method, version: api === "SYNO.API.Auth" ? "7" : "1" });
  const url = new URL(
    api === "SYNO.API.Auth" ? "/webapi/auth.cgi" : "/webapi/entry.cgi",
    config.NAS_API_ORIGIN,
  );
  for (const [key, value] of Object.entries(params))
    form.set(key, typeof value === "string" ? value : JSON.stringify(value));
  if (session) {
    // DSM Core authenticates before parsing POST fields. Never log request URLs.
    url.searchParams.set("_sid", session.sid);
    if (session.synotoken) url.searchParams.set("SynoToken", session.synotoken);
  }
  const body = form.toString();
  try {
    const payload = await new Promise<unknown>((resolve, reject) => {
      const req = request(
        url,
        {
          method: "POST",
          ca: config.NAS_API_CA_PEM?.replaceAll("\\n", "\n"),
          servername: config.NAS_API_SERVERNAME,
          headers: {
            "content-type": "application/x-www-form-urlencoded",
            "content-length": Buffer.byteLength(body),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let bytes = 0;
          res.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > 1024 * 1024) req.destroy(new NasError("nas_response_limit"));
            else chunks.push(chunk);
          });
          res.on("error", reject);
          res.on("end", () => {
            if (res.statusCode !== 200) return reject(new NasError("nas_unavailable"));
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch {
              reject(new NasError("nas_invalid_response"));
            }
          });
        },
      );
      const deadline = setTimeout(() => req.destroy(new NasError("nas_timeout")), 10000);
      req.on("close", () => clearTimeout(deadline));
      req.on("error", reject);
      req.end(body);
    });
    const result = responseSchema.parse(payload);
    if (!result.success) throw new NasError(`nas_api_${result.error?.code ?? "failure"}`);
    return result.data;
  } catch (error) {
    if (error instanceof NasError) throw error;
    // Never propagate request bodies, passwords, SID or upstream error strings to logs/UI.
    throw new NasError("nas_unavailable");
  }
}

export async function withDsm<T>(
  config: Config,
  action: (session: DsmSession) => Promise<T>,
): Promise<T> {
  const session = z.object({ sid: z.string().min(1), synotoken: z.string().optional() }).parse(
    await dsmRequest(config, "SYNO.API.Auth", "login", {
      account: config.NAS_API_USERNAME,
      passwd: config.NAS_API_PASSWORD,
      session: "HsuLabPortal",
      format: "sid",
      enable_syno_token: "yes",
    }),
  );
  try {
    return await action(session);
  } finally {
    await dsmRequest(config, "SYNO.API.Auth", "logout", { session: "HsuLabPortal" }, session).catch(
      () => {},
    );
  }
}

export const dsmUserSchema = z.object({
  name: z.string(),
  uid: z.number().int(),
  description: z.string(),
  expired: z.string(),
  email: z.string().optional(),
});
export async function dsmUser(config: Config, sid: DsmSession, username: string) {
  const result = await dsmRequest(
    config,
    "SYNO.Core.User",
    "get",
    { name: username, additional: ["description", "expired", "email"] },
    sid,
  );
  return z.object({ users: z.array(dsmUserSchema).length(1) }).parse(result).users[0]!;
}

export async function passwordStrength(config: Config, sid: DsmSession, password: string) {
  return z
    .object({ score: z.number().int().min(0).max(4), entropy: z.number().nonnegative() })
    .parse(await dsmRequest(config, "SYNO.Core.User.PasswordMeter", "evaluate", { password }, sid));
}
