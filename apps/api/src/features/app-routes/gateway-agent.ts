import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { hostname } from "node:os";
import { connect } from "node:tls";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  configProblems,
  gatewayConfigSchema,
  parseCidrList,
  renderTraefik,
  verifyConfig,
  type GatewayConfig,
  type RenderOptions,
} from "./gateway-config.ts";

/**
 * Apps-gateway agent, next to Traefik. It pulls the signed configuration from Portal, verifies
 * the signature and every invariant again, never goes back to an older version, and replaces
 * Traefik's dynamic file atomically. The last applied version is kept on disk, so the gateway
 * keeps serving it when Portal is unreachable or after a restart.
 */

const settingsSchema = z.object({
  PORTAL_INTERNAL_URL: z.url(),
  GATEWAY_AGENT_TOKEN: z.string().min(32),
  GATEWAY_CONFIG_PUBLIC_KEY: z.string().min(40),
  FORWARD_AUTH_SECRET: z.string().min(32),
  GATEWAY_DYNAMIC_FILE: z.string().default("/etc/traefik/dynamic/apps.yaml"),
  GATEWAY_STATE_DIR: z.string().default("/var/lib/gateway-agent"),
  GATEWAY_AGENT_ID: z
    .string()
    .regex(/^[A-Za-z0-9._-]{1,64}$/)
    .default(hostname().slice(0, 64)),
  GATEWAY_POLL_SECONDS: z.coerce.number().int().min(5).max(600).default(15),
  GATEWAY_MAINTENANCE_PORT: z.coerce.number().int().min(1).max(65535).default(8081),
  // Only when Traefik does not share the agent's network namespace (the pod default does).
  GATEWAY_MAINTENANCE_BIND: z.string().default("127.0.0.1"),
  GATEWAY_MAINTENANCE_URL: z.url().optional(),
  GATEWAY_TRAEFIK_PORTAL_URL: z.url().optional(),
  GATEWAY_CERT_RESOLVER: z.string().default("letsencrypt"),
  /** Traefik's TLS entrypoint, probed locally to report the wildcard certificate's expiry. */
  GATEWAY_TLS_PROBE: z
    .string()
    .regex(/^[A-Za-z0-9.-]+:\d{1,5}$/)
    .default("127.0.0.1:8443"),
  GATEWAY_BLOCKED_CIDRS: z.string().optional(),
});
type Settings = z.infer<typeof settingsSchema>;

export type Signed = { version: number; body: string; signature: string };

/**
 * Decides whether a signed configuration may replace what is applied. Returns the parsed
 * configuration, or why it was refused (the applied one then stays in place).
 */
export function acceptConfig(
  signed: Signed,
  appliedVersion: number | null,
  publicKey: string,
  blocked: string | undefined,
): { config: GatewayConfig } | { refused: string } {
  if (!verifyConfig(signed.body, signed.signature, publicKey)) return { refused: "bad_signature" };
  let parsed: GatewayConfig;
  try {
    parsed = gatewayConfigSchema.parse(JSON.parse(signed.body));
  } catch {
    return { refused: "bad_schema" };
  }
  if (parsed.version !== signed.version) return { refused: "version_mismatch" };
  // A replayed or restored older version never replaces a newer one.
  if (appliedVersion !== null && parsed.version < appliedVersion)
    return { refused: "older_version" };
  const problems = configProblems(parsed, parseCidrList(blocked));
  if (problems.length) return { refused: `invalid: ${problems[0]}` };
  return { config: parsed };
}

async function writeAtomically(path: string, contents: string) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, contents, { mode: 0o600 });
  await rename(temporary, path);
}

/**
 * Expiry of the certificate Traefik serves for the suffix, read over a local TLS handshake
 * (Traefik keeps acme.json private to itself). Null until a real wildcard certificate is served.
 */
function certificateExpiry(probe: string, suffix: string | null): Promise<string | null> {
  if (!suffix) return Promise.resolve(null);
  const [host = "127.0.0.1", port = "8443"] = probe.split(":");
  return new Promise((resolve) => {
    const socket = connect({
      host,
      port: Number(port),
      servername: `gateway-probe.${suffix}`,
      rejectUnauthorized: false,
      timeout: 5000,
    });
    const done = (value: string | null) => {
      socket.destroy();
      resolve(value);
    };
    socket.once("secureConnect", () => {
      const certificate = socket.getPeerCertificate();
      const names = certificate.subjectaltname ?? "";
      done(
        names.split(", ").includes(`DNS:*.${suffix}`) && certificate.valid_to
          ? new Date(certificate.valid_to).toISOString()
          : null,
      );
    });
    socket.once("timeout", () => done(null));
    socket.once("error", () => done(null));
  });
}

const maintenancePage = `<!doctype html><html lang="zh-Hant"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>服務暫停中</title><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;background:#f6f5f0;color:#191c18"><main style="max-width:28rem;padding:2rem;text-align:center"><h1 style="font-size:1.4rem">這個服務目前暫停中</h1><p style="color:#5b6157">管理員暫時停用了這個入口，請稍後再試或聯絡實驗室管理員。</p></main></body></html>`;

export { settingsSchema as agentSettingsSchema };

export async function runAgent(settings: Settings) {
  const lastGood = join(settings.GATEWAY_STATE_DIR, "last-good.json");
  const options: RenderOptions = {
    portalApiUrl: (settings.GATEWAY_TRAEFIK_PORTAL_URL ?? settings.PORTAL_INTERNAL_URL).replace(
      /\/$/,
      "",
    ),
    proxySecret: settings.FORWARD_AUTH_SECRET,
    maintenanceUrl:
      settings.GATEWAY_MAINTENANCE_URL ?? `http://127.0.0.1:${settings.GATEWAY_MAINTENANCE_PORT}`,
    certResolver: settings.GATEWAY_CERT_RESOLVER,
  };
  let applied: GatewayConfig | null = null;
  let lastError: string | null = null;

  async function apply(signed: Signed, source: "portal" | "disk") {
    const decision = acceptConfig(
      signed,
      applied?.version ?? null,
      settings.GATEWAY_CONFIG_PUBLIC_KEY,
      settings.GATEWAY_BLOCKED_CIDRS,
    );
    if ("refused" in decision) {
      lastError = `${source}: ${decision.refused}`;
      return;
    }
    if (applied?.version === decision.config.version) return;
    await writeAtomically(
      settings.GATEWAY_DYNAMIC_FILE,
      `${JSON.stringify(renderTraefik(decision.config, options), null, 2)}\n`,
    );
    if (source === "portal") await writeAtomically(lastGood, JSON.stringify(signed));
    applied = decision.config;
    lastError = null;
    process.stdout.write(`Applied gateway configuration v${applied.version} (${source}).\n`);
  }

  // Serve the last verified configuration before Portal answers.
  try {
    await apply(JSON.parse(await readFile(lastGood, "utf8")) as Signed, "disk");
  } catch {
    process.stdout.write("No stored gateway configuration yet.\n");
  }

  const server = createServer((request, response) => {
    if (request.url === "/healthz") {
      response.writeHead(applied ? 200 : 503, { "content-type": "text/plain" });
      response.end(applied ? `v${applied.version}` : "no configuration");
      return;
    }
    response.writeHead(503, {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "retry-after": "300",
    });
    response.end(maintenancePage);
  });
  server.listen(settings.GATEWAY_MAINTENANCE_PORT, settings.GATEWAY_MAINTENANCE_BIND);

  const headers = { authorization: `Bearer ${settings.GATEWAY_AGENT_TOKEN}` };
  const portal = settings.PORTAL_INTERNAL_URL.replace(/\/$/, "");
  async function tick() {
    try {
      const response = await fetch(`${portal}/api/v1/gateway-agent/config`, {
        headers,
        signal: AbortSignal.timeout(10_000),
      });
      if (response.status === 200) await apply((await response.json()) as Signed, "portal");
      else if (response.status !== 204) lastError = `portal: HTTP ${response.status}`;
    } catch {
      lastError = "portal: unreachable (keeping the applied configuration)";
    }
    try {
      await fetch(`${portal}/api/v1/gateway-agent/report`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          agentId: settings.GATEWAY_AGENT_ID,
          appliedVersion: applied?.version ?? null,
          error: lastError?.slice(0, 500) ?? null,
          certificateNotAfter: await certificateExpiry(
            settings.GATEWAY_TLS_PROBE,
            applied?.suffix ?? null,
          ),
        }),
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      /* Reported again next tick. */
    }
  }

  let stopped = false;
  const stop = () => {
    stopped = true;
    server.close();
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
  while (!stopped) {
    await tick();
    await new Promise((resolve) => setTimeout(resolve, settings.GATEWAY_POLL_SECONDS * 1000));
  }
}

if (import.meta.main) await runAgent(settingsSchema.parse(process.env));
