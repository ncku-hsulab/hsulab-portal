import { BlockList } from "node:net";
import { z } from "zod";

const nonPublicWan = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
] as const)
  nonPublicWan.addSubnet(address, prefix, "ipv4");

/** 32 bytes in their one base64url form. */
function isRawEd25519Key(value: string): boolean {
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === 32 && bytes.toString("base64url") === value;
}

const envSchema = z.object({
  DATABASE_URL: z.string().url(),
  PUBLIC_ORIGIN: z.string().url(),
  /** The release tag this image was built from (Dockerfile ARG); absent in development. */
  // Display only: an unusual value never stops the API from starting.
  PORTAL_VERSION: z.string().max(40).optional(),
  OTP_SECRET: z.string().min(32),
  SMTP_URL: z.string().url().optional(),
  MAIL_FROM: z.email().optional(),
  S3_ENDPOINT: z.url().optional(),
  S3_REGION: z.string().min(1).default("us-east-1"),
  S3_BUCKET: z.string().min(3).max(63).optional(),
  S3_MAIL_BUCKET: z.string().min(3).max(63).optional(),
  MAILBOX_STORAGE_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(10 * 1024 ** 3),
  MAILBOX_WORKER_ORIGIN: z.url().optional(),
  MAILBOX_WORKER_CHANNEL: z.enum(["production", "development"]).default("production"),
  MAILBOX_SIGNING_JWK: z.string().optional(),
  MAILBOX_VERIFY_JWK: z.string().optional(),
  MAILBOX_STORAGE_TOKEN: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
  S3_FORCE_PATH_STYLE: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true"),
  MAIL_WORKER_URL: z.string().url().optional(),
  MAIL_WORKER_TOKEN: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  // Web Push (VAPID, base64url). Push stays off until both keys are set.
  WEB_PUSH_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{87}$/)
    .optional(),
  WEB_PUSH_PRIVATE_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  /** The VAPID contact push services may use about this sender. */
  WEB_PUSH_SUBJECT: z
    .string()
    .regex(/^(mailto:[^\s@]+@[^\s@]+|https:\/\/\S+)$/)
    .default("mailto:contact@hsulab.net"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  HOST: z.ipv4().default("127.0.0.1"),
  OIDC_ISSUER: z.string().url().optional(),
  OIDC_PORT: z.coerce.number().int().min(1).max(65535).default(3002),
  WEBSITE_DIRECTORY_CLIENT_ID: z.string().min(1).default("lab-website"),
  /** Website API audience for CLI access tokens (e.g. https://hsulab.net/api); unset disables it. */
  WEBSITE_API_RESOURCE: z.url().optional(),
  OIDC_STORAGE_KEY: z.string().optional(),
  OIDC_COOKIE_KEYS: z.string().optional(),
  OIDC_JWKS_JSON: z.string().optional(),
  OIDC_CLIENTS_JSON: z.string().optional(),
  NAS_OIDC_CLIENT_ID: z.string().min(1).default("hsulab-nas"),
  NAS_SYNC_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  /** Where members open DSM; shown in the app list and on their NAS account page. */
  NAS_DSM_URL: z.url().default("https://nas.hsulab.net/"),
  NAS_API_ORIGIN: z.url().optional(),
  NAS_API_USERNAME: z.string().min(1).optional(),
  NAS_API_PASSWORD: z.string().min(32).optional(),
  NAS_API_CA_PEM: z.string().min(100).optional(),
  NAS_API_SERVERNAME: z.string().min(1).default("synology"),
  /**
   * File Station path of an administrators-only folder that receives a deleted member's home
   * folder (e.g. /admin/portal-deleted-homes). Unset: deleted members' NAS accounts wait, and
   * administrators are alerted, until it is configured.
   */
  NAS_DELETED_HOMES_FOLDER: z
    .string()
    .regex(/^(\/[A-Za-z0-9][A-Za-z0-9._-]{0,63}){2,6}$/)
    .refine((value) => !value.split("/").some((part) => part === "." || part === ".."))
    .refine((value) => !/^\/homes?\//.test(value), "not inside the homes share")
    .optional(),
  /** The NAS as a HsuLab Connect machine, for GET /me/machine-accounts; unset: none is matched. */
  NAS_CONNECT_MACHINE_ID: z
    .uuid()
    .transform((value) => value.toLowerCase())
    .optional(),
  SAML_ISSUER: z.string().url().optional(),
  SAML_PORT: z.coerce.number().int().min(1).max(65535).default(3003),
  // Apps gateway: routes `<label>.<suffix>`; publishing is enabled when the suffix, the
  // Ed25519 signing key (base64 PKCS#8 DER) and the agent token are all set.
  APP_ROUTE_SUFFIX: z
    .string()
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
    .optional(),
  // Internal (LAN/VPN) routes; WAN routes stay under APP_ROUTE_SUFFIX.
  APP_ROUTE_INTERNAL_SUFFIX: z
    .string()
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
    .optional(),
  // Infrastructure routes (zone INFRA, administrators only, WAN): `<label>.<this>`. Unset: no
  // INFRA zone. Set it only once every gateway agent accepts `infraSuffix` (2026-12-08).
  APP_ROUTE_INFRA_SUFFIX: z
    .string()
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
    .optional(),
  // The lab's own domains, comma separated. A route's custom domain under one of them (other
  // than the route suffixes) only administrators set; each apex is the website and reserved.
  APP_ROUTE_LAB_DOMAINS: z
    .string()
    .default("hsulab.net")
    .transform((value) =>
      value
        .split(",")
        .map((domain) => domain.trim().toLowerCase())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/))),
  // Personal address prefixes (個人網址): Portal writes `*.<prefix>.<suffix>` wildcard records with
  // this token (Zone · DNS · Edit on the one zone, nothing else; see deploy/k8s/README.md). Unset:
  // no records, and member addresses wait for per-host certificates. Never logged.
  CLOUDFLARE_DNS_TOKEN: z.string().min(20).optional(),
  // The zone the records go into, by name. Unset: the zone that holds APP_ROUTE_SUFFIX.
  CLOUDFLARE_DNS_ZONE: z
    .string()
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)
    .optional(),
  GATEWAY_CONFIG_SIGNING_KEY: z.string().min(40).optional(),
  GATEWAY_AGENT_TOKEN: z.string().min(32).optional(),
  GATEWAY_WAN_ADDRESS: z
    .ipv4()
    .refine((address) => !nonPublicWan.check(address, "ipv4"), "Expected a public IPv4 address")
    .optional(),
  GATEWAY_WAN_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  // Extra targets never allowed (e.g. the k3s node itself or the real cluster CIDRs).
  GATEWAY_BLOCKED_CIDRS: z.string().optional(),
  GATEWAY_ALLOW_ANY_UPSTREAM: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  // HsuLab Connect bridge (P1–P7): seals Portal's Connect signing keys and forwarded push
  // tokens. Unset leaves every connect-bridge endpoint answering 503 and issues no tokens.
  CONNECT_GATEWAY_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  CONNECT_TERMINAL_PUBLIC_KEY: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .optional(),
  CONNECT_SEALING_KEY: z.string().min(32).optional(),
  // Adds a member's new Passkey to the member's device chain: base64 PKCS#8 DER Ed25519 private key.
  // Its public half must be in CONNECT_MEMBER_PUBLIC_KEYS. Unset: Portal signs no such link, and a device
  // that already signs approves the Passkey instead.
  CONNECT_MEMBER_KEY: z.string().min(40).optional(),
  // Every raw public member key (base64url, comma-separated) that Connect and the machines may trust. List a
  // key two hours before CONNECT_MEMBER_KEY uses it, and never remove one: its links would stop verifying.
  CONNECT_MEMBER_PUBLIC_KEYS: z
    .string()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((key) => key.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().refine(isRawEd25519Key, "Not a raw Ed25519 public key"))),
  /** The Connect API origin: the JWT audience, the token resource and push action target. */
  CONNECT_AUDIENCE: z.url().default("https://connect.hsulab.net"),
  // Service status: Portal reads probe and cluster metrics from this Prometheus (HTTP API).
  PROMETHEUS_URL: z.url().optional(),
  // Bearer token Prometheus presents to read probe targets (http_sd); unset disables the list.
  PROBE_SD_TOKEN: z.string().min(32).optional(),
  // Bearer token Alertmanager presents to POST /api/v1/internal/alerts; unset answers 404.
  ALERTMANAGER_WEBHOOK_TOKEN: z.string().min(32).optional(),
  // The lab website, probed as a core service next to Portal itself.
  PROBE_WEBSITE_URL: z.url().default("https://hsulab.net/"),
  // GitHub / Discord sign-in and linking; each provider is enabled when both are set.
  GITHUB_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  // Provider-management identifiers are independent of social sign-in. The two secrets (GitHub App
  // key, Cloudflare token) are not part of the API's configuration: only the inventory worker reads
  // them (inventorySchema), so the API container runs without them (infra audit C2, 2026-12-09).
  SYNC_GITHUB_ORG: z
    .string()
    .regex(/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/)
    .default("ncku-hsulab"),
  SYNC_GITHUB_APP_ID: z.string().regex(/^\d+$/).optional(),
  SYNC_GITHUB_INSTALLATION_ID: z.string().regex(/^\d+$/).optional(),
  SYNC_GITHUB_MEMBERSHIP_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  SYNC_GITHUB_ADMIN_TEAM: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,99}$/)
    .optional(),
  SYNC_CLOUDFLARE_ACCOUNT_ID: z
    .string()
    .regex(/^[a-f0-9]{32}$/)
    .optional(),
  // 0 is manual-only until the deployment's cadence has been approved.
  SYNC_INTERVAL_MINUTES: z.coerce.number().int().min(0).max(1440).default(0),
  DISCORD_CLIENT_ID: z.string().min(1).optional(),
  DISCORD_CLIENT_SECRET: z.string().min(1).optional(),
  // Encrypts authenticator (TOTP) seeds: 32 random bytes, base64. Without it TOTP stays off.
  MFA_ENCRYPTION_KEY: z.string().optional(),
  // Cloudflare Turnstile on sign-in, guest codes and access requests. Both unset: off.
  TURNSTILE_SITE_KEY: z.string().min(1).optional(),
  TURNSTILE_SECRET_KEY: z.string().min(1).optional(),
  // Forwarded addresses are accepted only from these exact socket peers.
  TRUSTED_PROXY_IPS: z
    .string()
    .default("127.0.0.1,::1")
    .transform((value) => value.split(",").map((ip) => ip.trim()))
    .pipe(z.array(z.union([z.ipv4(), z.ipv6()]))),
  TRUST_PROXY: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
});

export type Config = z.infer<typeof envSchema>;

const inventorySchema = envSchema
  .pick({
    DATABASE_URL: true,
    SYNC_GITHUB_ORG: true,
    SYNC_GITHUB_APP_ID: true,
    SYNC_GITHUB_INSTALLATION_ID: true,
    SYNC_GITHUB_MEMBERSHIP_ENABLED: true,
    SYNC_GITHUB_ADMIN_TEAM: true,
    SYNC_CLOUDFLARE_ACCOUNT_ID: true,
    SYNC_INTERVAL_MINUTES: true,
  })
  .extend({
    SYNC_GITHUB_PRIVATE_KEY_PEM: z.string().min(1).optional(),
    SYNC_CLOUDFLARE_TOKEN: z.string().min(20).optional(),
  });
export type InventoryConfig = z.infer<typeof inventorySchema>;

/** The worker does not receive identity, session, mail or S3 secrets. */
export function readInventoryConfig(source: NodeJS.ProcessEnv = process.env): InventoryConfig {
  const config = inventorySchema.parse(source);
  validateInventoryConfig(config);
  return config;
}

/** The worker holds the secrets, so it checks that each configured provider has its own. */
function validateInventoryConfig(config: InventoryConfig): void {
  validateInventoryIdentifiers(config);
  if (Boolean(config.SYNC_GITHUB_APP_ID) !== Boolean(config.SYNC_GITHUB_PRIVATE_KEY_PEM))
    throw new Error("Configure all GitHub inventory App credentials");
  if (Boolean(config.SYNC_CLOUDFLARE_ACCOUNT_ID) !== Boolean(config.SYNC_CLOUDFLARE_TOKEN))
    throw new Error("Configure both Cloudflare inventory account and read-only token");
}

/** What both the API and the worker can check: the non-secret identifiers and the schedule. */
function validateInventoryIdentifiers(
  config: Pick<
    Config,
    | "SYNC_GITHUB_APP_ID"
    | "SYNC_GITHUB_INSTALLATION_ID"
    | "SYNC_GITHUB_MEMBERSHIP_ENABLED"
    | "SYNC_INTERVAL_MINUTES"
  >,
): void {
  if (Boolean(config.SYNC_GITHUB_APP_ID) !== Boolean(config.SYNC_GITHUB_INSTALLATION_ID))
    throw new Error("Configure all GitHub inventory App credentials");
  if (config.SYNC_GITHUB_MEMBERSHIP_ENABLED && !config.SYNC_GITHUB_APP_ID)
    throw new Error("GitHub membership synchronization requires App credentials");
  if (config.SYNC_INTERVAL_MINUTES > 0 && config.SYNC_INTERVAL_MINUTES < 15)
    throw new Error("Inventory schedule must be manual-only or at least 15 minutes");
}

export function readConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const config = envSchema.parse(source);
  validateInventoryIdentifiers(config);
  const nas = [
    config.NAS_API_ORIGIN,
    config.NAS_API_USERNAME,
    config.NAS_API_PASSWORD,
    config.NAS_API_CA_PEM,
  ];
  if (nas.some(Boolean) && !nas.every(Boolean)) throw new Error("Configure all NAS API settings");
  if (config.NAS_API_ORIGIN) {
    const url = new URL(config.NAS_API_ORIGIN);
    if (
      url.protocol !== "https:" ||
      url.origin !== config.NAS_API_ORIGIN ||
      url.username ||
      url.password
    )
      throw new Error("NAS API requires an exact HTTPS origin");
  }
  const mailbox = [
    config.MAILBOX_WORKER_ORIGIN,
    config.MAILBOX_SIGNING_JWK,
    config.MAILBOX_VERIFY_JWK,
    config.MAILBOX_STORAGE_TOKEN,
    config.S3_MAIL_BUCKET,
  ];
  if (mailbox.some(Boolean) && !mailbox.every(Boolean))
    throw new Error("Configure all mailbox settings");
  if (config.MAILBOX_WORKER_ORIGIN) {
    const url = new URL(config.MAILBOX_WORKER_ORIGIN);
    const localPortal = ["localhost", "127.0.0.1"].includes(new URL(config.PUBLIC_ORIGIN).hostname);
    const localWorker =
      url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
    if (
      (url.protocol !== "https:" && !(localPortal && localWorker)) ||
      url.origin !== config.MAILBOX_WORKER_ORIGIN
    )
      throw new Error("Mailbox Worker requires HTTPS except between local loopback origins");
    if (config.MAILBOX_WORKER_CHANNEL === "development" && !localPortal)
      throw new Error("Development mailbox requires a local Portal origin");
  }
  const s3 = [config.S3_BUCKET, config.S3_ACCESS_KEY_ID, config.S3_SECRET_ACCESS_KEY];
  if (s3.some(Boolean) && !s3.every(Boolean))
    throw new Error("Configure all S3 bucket credentials");
  if (config.S3_ENDPOINT) {
    const url = new URL(config.S3_ENDPOINT);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error("Invalid S3 endpoint");
  }
  if (config.CONNECT_MEMBER_KEY && !config.CONNECT_SEALING_KEY)
    throw new Error("CONNECT_MEMBER_KEY needs CONNECT_SEALING_KEY: Connect could not read the key");
  if (Boolean(config.WEB_PUSH_PUBLIC_KEY) !== Boolean(config.WEB_PUSH_PRIVATE_KEY))
    throw new Error("WEB_PUSH_PUBLIC_KEY and WEB_PUSH_PRIVATE_KEY must be configured together");
  if (Boolean(config.MAIL_WORKER_URL) !== Boolean(config.MAIL_WORKER_TOKEN))
    throw new Error("MAIL_WORKER_URL and MAIL_WORKER_TOKEN must be configured together");
  if (config.MAIL_WORKER_URL) {
    const mailUrl = new URL(config.MAIL_WORKER_URL);
    if (
      mailUrl.protocol !== "https:" &&
      !(mailUrl.protocol === "http:" && ["127.0.0.1", "localhost"].includes(mailUrl.hostname))
    )
      throw new Error("MAIL_WORKER_URL requires HTTPS except on local loopback");
    if (
      mailUrl.pathname !== "/send" ||
      mailUrl.search ||
      mailUrl.hash ||
      mailUrl.username ||
      mailUrl.password
    )
      throw new Error(
        "MAIL_WORKER_URL must be the /send endpoint without credentials or query parameters",
      );
    if (config.SMTP_URL) throw new Error("Choose MAIL_WORKER_URL or SMTP_URL, not both");
  }
  if (config.PROMETHEUS_URL) {
    const url = new URL(config.PROMETHEUS_URL);
    if (
      !["http:", "https:"].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash
    )
      throw new Error("PROMETHEUS_URL must be an http(s) URL without credentials or query");
  }
  if (config.WEBSITE_API_RESOURCE) {
    const url = new URL(config.WEBSITE_API_RESOURCE);
    if (
      (url.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(url.hostname)) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname.endsWith("/") ||
      url.href !== config.WEBSITE_API_RESOURCE
    )
      throw new Error(
        "WEBSITE_API_RESOURCE must be an HTTPS URL with a path, no trailing slash, query or credentials",
      );
  }
  const connect = new URL(config.CONNECT_AUDIENCE);
  if (
    connect.origin !== config.CONNECT_AUDIENCE ||
    (connect.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(connect.hostname))
  )
    throw new Error("CONNECT_AUDIENCE must be an HTTPS origin without a path");
  // The INFRA name may not equal, or sit under, a route suffix (nor the other way round): one
  // wildcard would then take the other zone's names (2026-12-08).
  if (config.APP_ROUTE_INFRA_SUFFIX) {
    const infra = config.APP_ROUTE_INFRA_SUFFIX;
    for (const suffix of [config.APP_ROUTE_SUFFIX, config.APP_ROUTE_INTERNAL_SUFFIX]) {
      if (
        suffix &&
        (infra === suffix || infra.endsWith(`.${suffix}`) || suffix.endsWith(`.${infra}`))
      )
        throw new Error(
          "APP_ROUTE_INFRA_SUFFIX must not equal or overlap APP_ROUTE_SUFFIX or APP_ROUTE_INTERNAL_SUFFIX",
        );
    }
  }
  // The DNS zone must hold the route suffixes: its records are the suffixes' wildcards.
  if (config.CLOUDFLARE_DNS_TOKEN) {
    if (!config.APP_ROUTE_SUFFIX) throw new Error("CLOUDFLARE_DNS_TOKEN requires APP_ROUTE_SUFFIX");
    const zone = config.CLOUDFLARE_DNS_ZONE ?? null;
    for (const suffix of [config.APP_ROUTE_SUFFIX, config.APP_ROUTE_INTERNAL_SUFFIX]) {
      if (suffix && zone && suffix !== zone && !suffix.endsWith(`.${zone}`))
        throw new Error(
          "CLOUDFLARE_DNS_ZONE must contain APP_ROUTE_SUFFIX and APP_ROUTE_INTERNAL_SUFFIX",
        );
    }
  }
  const publicUrl = new URL(config.PUBLIC_ORIGIN);
  if (config.PUBLIC_ORIGIN !== publicUrl.origin)
    throw new Error("PUBLIC_ORIGIN must be an origin without a path");
  if (publicUrl.protocol !== "https:" && !["127.0.0.1", "localhost"].includes(publicUrl.hostname))
    throw new Error("PUBLIC_ORIGIN requires HTTPS");
  for (const issuer of [config.OIDC_ISSUER, config.SAML_ISSUER]) {
    if (issuer && new URL(issuer).hostname !== publicUrl.hostname)
      throw new Error("SSO issuer and dashboard must use the same host for host-only sessions");
  }
  return config;
}
