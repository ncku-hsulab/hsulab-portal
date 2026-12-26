import { writeFileSync, mkdirSync, readFileSync } from "node:fs";
import { connectResources } from "./connect.mjs";
const ns = "hsulab-production";
const node = "k8s-control-plane";
const images = Object.fromEntries(
  ["WEB_IMAGE", "PORTAL_IMAGE", "DASHBOARD_IMAGE"].map((key) => {
    const value = process.env[key];
    if (
      !/^ghcr\.io\/ncku-hsulab\/hsulab-(?:web|portal|portal-dashboard)@sha256:[a-f0-9]{64}$/.test(
        value ?? "",
      )
    )
      throw new Error(`Immutable ${key} required`);
    return [key, value];
  }),
);
const pgImage =
  "postgres:17.11@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f";
const traefikImage =
  "traefik:v3.7.13@sha256:24841fe2de7304c149343d877d2923b4c8800a38ba015dea9174c23b20e344a0";
const items = [
  {
    apiVersion: "v1",
    kind: "Namespace",
    metadata: {
      name: ns,
      labels: {
        "app.kubernetes.io/part-of": "hsulab",
        "pod-security.kubernetes.io/enforce": "baseline",
        // The application pods meet `restricted`; warn and audit on anything that does not,
        // before enforce moves up.
        "pod-security.kubernetes.io/warn": "restricted",
        "pod-security.kubernetes.io/audit": "restricted",
      },
    },
  },
];
function add(kind, name, spec, apiVersion = "apps/v1") {
  items.push({
    apiVersion,
    kind,
    metadata: { name, namespace: ns, labels: { "app.kubernetes.io/part-of": "hsulab" } },
    ...spec,
  });
}
const env = (name, value) => ({ name, value });
const sec = (name, key, secret = "infra") => ({
  name,
  valueFrom: { secretKeyRef: { name: secret, key } },
});
const limits = (memory, cpu = "1000m", request = "64Mi") => ({
  requests: { cpu: "25m", memory: request },
  limits: { cpu, memory },
});
const security = { allowPrivilegeEscalation: false, capabilities: { drop: ["ALL"] } };
/**
 * Application containers (Pod Security `restricted`): a fixed non-root user, a read-only root
 * filesystem and no capabilities. The images' users are not numeric (`node`, `bun`, `nginx`), so
 * the uid is set here for runAsNonRoot to verify. Each one writes only to its own /tmp emptyDir.
 */
const hardened = (uid) => ({
  ...security,
  readOnlyRootFilesystem: true,
  runAsNonRoot: true,
  runAsUser: uid,
  runAsGroup: uid,
});
// node:24 `node` and oven/bun `bun` are 1000; nginx-unprivileged is 101; Traefik runs as 65532.
const uid = { node: 1000, bun: 1000, nginx: 101, traefik: 65532 };
const tmpMount = (container) => ({ name: `tmp-${container}`, mountPath: "/tmp" });
const tmpVolume = (container) => ({ name: `tmp-${container}`, emptyDir: { sizeLimit: "64Mi" } });
const podSecurity = { runAsNonRoot: true, seccompProfile: { type: "RuntimeDefault" } };
// A stopping pod keeps serving until the Service and the tunnel stop sending it requests;
// without the pause, a rolling update returns 502 for a few seconds.
const drain = { preStop: { sleep: { seconds: 10 } } };
const pod = (app, containers, volumes = []) => ({
  metadata: { labels: { app } },
  spec: {
    nodeSelector: { "kubernetes.io/hostname": node },
    imagePullSecrets: [{ name: "ghcr-pull-secret" }],
    automountServiceAccountToken: false,
    terminationGracePeriodSeconds: 30,
    containers,
    volumes,
  },
});
function deployment(name, containers, volumes = [], replicas = 1) {
  add("Deployment", name, {
    spec: {
      replicas,
      // Old ReplicaSets are only rollback history; three are enough.
      revisionHistoryLimit: 3,
      selector: { matchLabels: { app: name } },
      template: pod(name, containers, volumes),
    },
  });
}
function service(name, selector, ports, extra = {}) {
  add(
    "Service",
    name,
    { spec: { type: "ClusterIP", selector: { app: selector }, ports, ...extra } },
    "v1",
  );
}
/**
 * The website and Portal run two replicas: a release replaces them one at a time (never
 * below one ready pod) and a voluntary disruption keeps one up. Requests from the tunnel
 * stay on one replica (ClientIP affinity) so per-process caches and a refresh-token
 * rotation in flight are never split between pods.
 */
function highlyAvailable(name) {
  const deployment = items.findLast(
    (item) => item.kind === "Deployment" && item.metadata.name === name,
  );
  deployment.spec.replicas = 2;
  deployment.spec.strategy = {
    type: "RollingUpdate",
    rollingUpdate: { maxUnavailable: 0, maxSurge: 1 },
  };
  add(
    "PodDisruptionBudget",
    name,
    { spec: { minAvailable: 1, selector: { matchLabels: { app: name } } } },
    "policy/v1",
  );
}
const sticky = {
  sessionAffinity: "ClientIP",
  sessionAffinityConfig: { clientIP: { timeoutSeconds: 10800 } },
};
function persistent(name, path, size) {
  const pv = `hsulab-${name}-do-not-delete`;
  items.push({
    apiVersion: "v1",
    kind: "PersistentVolume",
    metadata: { name: pv, labels: { "app.kubernetes.io/part-of": "hsulab" } },
    spec: {
      capacity: { storage: size },
      volumeMode: "Filesystem",
      accessModes: ["ReadWriteOnce"],
      persistentVolumeReclaimPolicy: "Retain",
      storageClassName: "",
      claimRef: { namespace: ns, name: pv },
      local: { path: `/srv/hsulab-data/${path}` },
      nodeAffinity: {
        required: {
          nodeSelectorTerms: [
            {
              matchExpressions: [{ key: "kubernetes.io/hostname", operator: "In", values: [node] }],
            },
          ],
        },
      },
    },
  });
  add(
    "PersistentVolumeClaim",
    pv,
    {
      spec: {
        accessModes: ["ReadWriteOnce"],
        storageClassName: "",
        volumeName: pv,
        resources: { requests: { storage: size } },
      },
    },
    "v1",
  );
  return { name: "data", persistentVolumeClaim: { claimName: pv } };
}
for (const [project, db, key] of [
  ["web", "hsulab_web", "WEB_DB_PASSWORD"],
  ["portal", "hsulab_portal", "PORTAL_DB_PASSWORD"],
]) {
  const name = `${project}-postgres`;
  const volume = persistent(`${project}-postgresql-17`, `${project}/postgresql-17`, "20Gi");
  add("StatefulSet", name, {
    spec: {
      serviceName: name,
      replicas: 1,
      selector: { matchLabels: { app: name } },
      template: pod(
        name,
        [
          {
            name: "postgres",
            image: pgImage,
            env: [
              env("POSTGRES_DB", db),
              env("POSTGRES_USER", db),
              sec("POSTGRES_PASSWORD", key),
              env("PGDATA", "/var/lib/postgresql/data/pgdata"),
            ],
            ports: [{ containerPort: 5432 }],
            resources: limits("1Gi"),
            volumeMounts: [{ name: "data", mountPath: "/var/lib/postgresql/data" }],
            readinessProbe: {
              exec: { command: ["pg_isready", "-U", db, "-d", db] },
              initialDelaySeconds: 5,
              periodSeconds: 10,
            },
            securityContext: { ...security, runAsUser: 999, runAsGroup: 999 },
          },
        ],
        [volume],
      ),
    },
  });
  service(name, name, [{ port: 5432, targetPort: 5432 }]);
  const s3 = `${project}-s3`;
  const s3Volume = persistent(`${project}-s3`, `${project}/s3`, "32Gi");
  add("StatefulSet", s3, {
    spec: {
      serviceName: s3,
      replicas: 1,
      selector: { matchLabels: { app: s3 } },
      template: pod(
        s3,
        [
          {
            name: "s3",
            image:
              "rustfs/rustfs:1.0.0@sha256:8cc9801755448b71a786705ce76692c77e14936cccd87cf2fc31842e58f4d1ff",
            env: [
              sec(
                "RUSTFS_ACCESS_KEY",
                project === "web" ? "S3_ACCESS_KEY_ID" : "PORTAL_S3_ACCESS_KEY_ID",
              ),
              sec(
                "RUSTFS_SECRET_KEY",
                project === "web" ? "S3_SECRET_ACCESS_KEY" : "PORTAL_S3_SECRET_ACCESS_KEY",
              ),
              env("RUSTFS_VOLUMES", "/data"),
              env("RUSTFS_CONSOLE_ENABLE", "false"),
            ],
            ports: [{ containerPort: 9000 }],
            resources: limits("512Mi"),
            volumeMounts: [{ name: "data", mountPath: "/data" }],
            readinessProbe: {
              tcpSocket: { port: 9000 },
              initialDelaySeconds: 5,
              periodSeconds: 10,
            },
            securityContext: { ...security, runAsUser: 10001, runAsGroup: 10001 },
          },
        ],
        [s3Volume],
      ),
    },
  });
  service(s3, s3, [{ port: 9000, targetPort: 9000 }]);
}
// Never retain URLs, credentials, or arbitrary headers. Core fields and headers
// are separate in Traefik; dropping headers alone still exposes calendar tokens.
const accessLogArgs = [
  "--accesslog=true",
  "--accesslog.format=json",
  "--accesslog.fields.defaultmode=drop",
  "--accesslog.fields.headers.defaultmode=drop",
  ...[
    "StartUTC",
    "RouterName",
    "ServiceName",
    "RequestMethod",
    "DownstreamStatus",
    "Duration",
    "RetryAttempts",
  ].map((name) => `--accesslog.fields.names.${name}=keep`),
];
const proxy = () => ({
  name: "proxy",
  image: traefikImage,
  args: [
    "--entrypoints.tunnel.address=:8080",
    "--entrypoints.tunnel.forwardedheaders.trustedips=10.42.0.0/16",
    "--providers.file.filename=/etc/traefik/routes.yaml",
    "--providers.file.watch=false",
    "--api.dashboard=false",
    ...accessLogArgs,
  ],
  ports: [{ containerPort: 8080 }],
  readinessProbe: { tcpSocket: { port: 8080 }, periodSeconds: 5 },
  resources: limits("128Mi"),
  securityContext: hardened(uid.traefik),
  volumeMounts: [{ name: "proxy-routes", mountPath: "/etc/traefik", readOnly: true }],
  lifecycle: drain,
});
// Cloudflare's published edge ranges (https://www.cloudflare.com/ips/), the same list as the shared
// Traefik's forwardedHeaders.trustedIPs in hsulab-infra.
const cloudflareRanges = [
  "173.245.48.0/20",
  "103.21.244.0/22",
  "103.22.200.0/22",
  "103.31.4.0/22",
  "141.101.64.0/18",
  "108.162.192.0/18",
  "190.93.240.0/20",
  "188.114.96.0/20",
  "197.234.240.0/22",
  "198.41.128.0/17",
  "162.158.0.0/15",
  "104.16.0.0/13",
  "104.24.0.0/14",
  "172.64.0.0/13",
  "131.0.72.0/22",
  "2400:cb00::/32",
  "2606:4700::/32",
  "2803:f800::/32",
  "2405:b500::/32",
  "2405:8100::/32",
  "2a06:98c0::/29",
  "2c0f:f248::/32",
];
// The visitor's address in the sidecar: the shared Traefik appends its peer to X-Forwarded-For
// (a Cloudflare edge for proxied requests, the visitor for LAN/VPN), and Cloudflare's own entry is
// the visitor. The rightmost entry outside Cloudflare's ranges is the visitor either way; one /64
// counts as one IPv6 visitor.
const visitorIp = { excludedIPs: cloudflareRanges, ipv6Subnet: 64 };
const edgeLimits = {
  "sign-in": {
    service: "api",
    paths:
      "PathPrefix(`/api/v1/auth/`) || PathPrefix(`/api/v1/gateway/sign-in/`) || PathPrefix(`/api/v1/email-change/`)",
    rate: { average: 60, period: "1m", burst: 120 },
  },
  "sign-in-oidc": {
    service: "oidc",
    paths: "PathPrefix(`/interaction/`)",
    rate: { average: 60, period: "1m", burst: 120 },
  },
  send: {
    service: "api",
    paths:
      "Path(`/api/v1/announcements`) || PathRegexp(`^/api/v1/me/push-subscriptions/[^/]+/test$`)",
    rate: { average: 20, period: "1m", burst: 40 },
  },
};
const terminalCsp =
  "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://connect.hsulab.net wss://connect.hsulab.net; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";
function routes(project) {
  const middlewares = {
    "tunnel-only": { ipAllowList: { sourceRange: ["10.42.0.0/16"] } },
    "https-origin": {
      headers: {
        customRequestHeaders: { "X-Forwarded-Proto": "https" },
        contentTypeNosniff: true,
        frameDeny: true,
        referrerPolicy: "no-referrer",
        permissionsPolicy: "camera=(), microphone=(), geolocation=()",
        stsSeconds: 86400,
        forceSTSHeader: true,
        // The website sends its own nonce CSP (website src/start.ts); a headers middleware would
        // replace it, so only Portal's origin gets one here.
        ...(project === "portal"
          ? {
              // Enforce immediately without blocking SSR hydration or existing animations.
              contentSecurityPolicy: "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
              contentSecurityPolicyReportOnly:
                "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
            }
          : {}),
      },
    },
  };
  // The web terminal's document (hsulab-connect PROTOCOL.md 12.8) has its own CSP, enforced, and
  // COOP. A headers middleware replaces the upstream CSP, so it cannot ride on https-origin:
  // terminal-origin is https-origin with the terminal's policy instead. Same values as nginx
  // (deploy/dashboard.conf) and apps/dashboard/terminal-headers.ts.
  if (project === "portal") {
    const { contentSecurityPolicyReportOnly: _siteReportOnly, ...shared } =
      middlewares["https-origin"].headers;
    middlewares["terminal-origin"] = {
      headers: {
        ...shared,
        contentSecurityPolicy: terminalCsp,
        customResponseHeaders: { "Cross-Origin-Opener-Policy": "same-origin" },
      },
    };
  }
  // Sign-in, workspace and the whole portal stay out of search results, even when linked.
  middlewares.noindex = {
    headers: { customResponseHeaders: { "X-Robots-Tag": "noindex, nofollow, noarchive" } },
  };
  const routers = {},
    services = {};
  const route = (name, rule, port, priority = 1, hidden = project === "portal") => {
    routers[name] = {
      rule,
      priority,
      entryPoints: ["tunnel"],
      middlewares: ["tunnel-only", "https-origin", ...(hidden ? ["noindex"] : [])],
      service: name,
    };
    services[name] = { loadBalancer: { servers: [{ url: `http://127.0.0.1:${port}` }] } };
  };
  if (project === "web") {
    route("web", "Host(`hsulab.net`)", 3000);
    route(
      "web-private",
      "Host(`hsulab.net`) && (Path(`/auth`) || PathPrefix(`/auth/`) || Path(`/workspace`) || PathPrefix(`/workspace/`))",
      3000,
      10,
      true,
    );
    // Same upstream as "web": one service, two routers.
    delete services["web-private"];
    routers["web-private"].service = "web";
  } else {
    route("dashboard", "Host(`portal.hsulab.net`)", 80);
    route("terminal", "Host(`portal.hsulab.net`) && Path(`/terminal.html`)", 80, 10);
    // Same upstream as "dashboard", with the terminal's headers instead of the site-wide ones.
    delete services.terminal;
    routers.terminal.service = "dashboard";
    routers.terminal.middlewares = routers.terminal.middlewares.map((name) =>
      name === "https-origin" ? "terminal-origin" : name,
    );
    route("api", "Host(`portal.hsulab.net`) && (PathPrefix(`/api/`) || Path(`/health`))", 3001, 10);
    route(
      "oidc",
      "Host(`portal.hsulab.net`) && (PathPrefix(`/.well-known/`) || Path(`/auth`) || PathPrefix(`/auth/`) || PathPrefix(`/token`) || Path(`/jwks`) || Path(`/me`) || PathPrefix(`/interaction/`) || PathPrefix(`/session/`) || Path(`/device`) || PathPrefix(`/device/`) || Path(`/api/v1/member-directory`))",
      3002,
      20,
    );
    route(
      "saml",
      "Host(`portal.hsulab.net`) && (PathPrefix(`/metadata/`) || PathPrefix(`/sso/`))",
      3003,
      20,
    );
    // The gateway identity and Connect token key sets are served by the API, ahead of the OIDC
    // /.well-known/ prefix.
    route(
      "gateway-keys",
      "Host(`portal.hsulab.net`) && (Path(`/.well-known/hsulab-gateway-keys.json`) || Path(`/.well-known/connect-token-keys.json`))",
      3001,
      30,
    );
    delete services["gateway-keys"];
    routers["gateway-keys"].service = "api";
    // Edge backstop for sign-in, mail and push sends only (POST). The API keeps its own, stricter
    // per-account limits; these are loose enough that people behind one campus address and the
    // CLI (which uses none of these paths) never reach them. Status polling (GET) is not limited.
    for (const [name, limit] of Object.entries(edgeLimits))
      middlewares[`limit-${name}`] = {
        rateLimit: { ...limit.rate, sourceCriterion: { ipStrategy: visitorIp } },
      };
    for (const [name, limit] of Object.entries(edgeLimits)) {
      routers[`limit-${name}`] = {
        rule: `Host(\`portal.hsulab.net\`) && Method(\`POST\`) && (${limit.paths})`,
        priority: 40,
        entryPoints: ["tunnel"],
        middlewares: ["tunnel-only", "https-origin", "noindex", `limit-${name}`],
        service: limit.service,
      };
    }
  }
  add(
    "ConfigMap",
    `${project}-proxy-routes`,
    { data: { "routes.yaml": JSON.stringify({ http: { middlewares, routers, services } }) } },
    "v1",
  );
  return [{ name: "proxy-routes", configMap: { name: `${project}-proxy-routes` } }];
}
const web = {
  name: "app",
  image: images.WEB_IMAGE,
  imagePullPolicy: "IfNotPresent",
  envFrom: [{ secretRef: { name: "web-runtime" } }],
  env: [
    env("HOST", "0.0.0.0"),
    env("PORT", "3000"),
    env("TRUSTED_PROXY_IPS", "127.0.0.1,::1"),
    // Read-only root: Bun's runtime transpiler cache would write under the home directory.
    env("BUN_RUNTIME_TRANSPILER_CACHE_PATH", "0"),
  ],
  resources: limits("1536Mi", "2000m", "256Mi"),
  ports: [{ containerPort: 3000 }],
  securityContext: hardened(uid.bun),
  volumeMounts: [tmpMount("app")],
  readinessProbe: { httpGet: { path: "/healthz", port: 3000 }, periodSeconds: 10 },
  lifecycle: drain,
  startupProbe: {
    httpGet: { path: "/zh", port: 3000, httpHeaders: [{ name: "Host", value: "hsulab.net" }] },
    timeoutSeconds: 10,
    periodSeconds: 5,
    failureThreshold: 24,
  },
  livenessProbe: {
    httpGet: { path: "/healthz", port: 3000 },
    periodSeconds: 20,
    failureThreshold: 6,
  },
};
deployment("web", [web, proxy("web")], [...routes("web"), tmpVolume("app")]);
highlyAvailable("web");
service("web", "web", [{ port: 8080, targetPort: 8080 }], sticky);
// The website background worker: invitation expiry, notification delivery, reminders, retention, image GC.
deployment(
  "web-worker",
  [
    {
      name: "worker",
      image: images.WEB_IMAGE,
      imagePullPolicy: "IfNotPresent",
      command: ["bun", "dist/workers/booking-expiry.mjs"],
      envFrom: [{ secretRef: { name: "web-runtime" } }],
      env: [env("BUN_RUNTIME_TRANSPILER_CACHE_PATH", "0")],
      resources: limits("256Mi"),
      securityContext: hardened(uid.bun),
      // The worker's heartbeat (tmpdir) that its probes read.
      volumeMounts: [tmpMount("worker")],
      readinessProbe: {
        exec: { command: ["bun", "dist/workers/booking-expiry.mjs", "--healthcheck"] },
        // A cold Bun start takes longer than the 1s default.
        timeoutSeconds: 10,
        periodSeconds: 30,
      },
      livenessProbe: {
        exec: { command: ["bun", "dist/workers/booking-expiry.mjs", "--healthcheck"] },
        initialDelaySeconds: 120,
        timeoutSeconds: 10,
        periodSeconds: 30,
        failureThreshold: 3,
      },
    },
  ],
  [tmpVolume("worker")],
);
// Inventory keys (GitHub App, Cloudflare): only the inventory container reads the secret ones.
// The API gets the identifiers it shows on 系統 › 同步, never the GitHub App private key or the
// Cloudflare token (portal-runtime is envFrom on the internet-facing API).
const inventorySecretKeys = ["SYNC_GITHUB_PRIVATE_KEY_PEM", "SYNC_CLOUDFLARE_TOKEN"];
const inventoryKeys = [
  "SYNC_GITHUB_ORG",
  "SYNC_GITHUB_APP_ID",
  "SYNC_GITHUB_INSTALLATION_ID",
  "SYNC_GITHUB_PRIVATE_KEY_PEM",
  "SYNC_GITHUB_MEMBERSHIP_ENABLED",
  "SYNC_GITHUB_ADMIN_TEAM",
  "SYNC_CLOUDFLARE_ACCOUNT_ID",
  "SYNC_CLOUDFLARE_TOKEN",
  "SYNC_INTERVAL_MINUTES",
];
const inventoryEnv = (key) => ({
  name: key,
  valueFrom: { secretKeyRef: { name: "portal-inventory", key, optional: true } },
});
const api = {
  name: "api",
  image: images.PORTAL_IMAGE,
  imagePullPolicy: "IfNotPresent",
  envFrom: [{ secretRef: { name: "portal-runtime" } }],
  env: [
    env("HOST", "0.0.0.0"),
    env("TRUST_PROXY", "true"),
    env("TRUSTED_PROXY_IPS", "127.0.0.1,::1"),
    // CONNECT_SEALING_KEY, and the optional CONNECT_MEMBER_PUBLIC_KEYS and CONNECT_MEMBER_KEY
    // (README.md, Connect member key), come from portal-runtime.
    // 服務狀態; PROBE_SD_TOKEN (Prometheus target list) comes from portal-runtime.
    env("PROMETHEUS_URL", "http://kube-stack-prometheus-kube-prometheus.monitoring.svc:9090"),
    ...inventoryKeys.filter((key) => !inventorySecretKeys.includes(key)).map(inventoryEnv),
  ],
  resources: limits("1Gi", "2000m", "256Mi"),
  ports: [{ containerPort: 3001 }],
  securityContext: hardened(uid.node),
  volumeMounts: [tmpMount("api")],
  readinessProbe: { httpGet: { path: "/health", port: 3001 }, periodSeconds: 10 },
  lifecycle: drain,
  livenessProbe: {
    httpGet: { path: "/health", port: 3001 },
    periodSeconds: 20,
    failureThreshold: 6,
  },
};
const dash = {
  name: "dashboard",
  image: images.DASHBOARD_IMAGE,
  imagePullPolicy: "IfNotPresent",
  resources: limits("128Mi"),
  // nginx-unprivileged (Dockerfile): port 80 binds without a capability because containerd 2
  // sets net.ipv4.ip_unprivileged_port_start=0 in pods; pid and temp files live in /tmp.
  ports: [{ containerPort: 80 }],
  securityContext: hardened(uid.nginx),
  volumeMounts: [tmpMount("dashboard")],
  readinessProbe: { httpGet: { path: "/healthz", port: 80 }, periodSeconds: 10 },
  lifecycle: drain,
};
const inventory = {
  name: "inventory",
  image: images.PORTAL_IMAGE,
  imagePullPolicy: "IfNotPresent",
  command: ["node", "apps/api/src/features/inventory/worker.ts"],
  env: [sec("DATABASE_URL", "DATABASE_URL", "portal-runtime"), ...inventoryKeys.map(inventoryEnv)],
  resources: limits("256Mi", "500m"),
  securityContext: hardened(uid.node),
  // The worker's heartbeat (tmpdir) that its liveness probe reads.
  volumeMounts: [tmpMount("inventory")],
  livenessProbe: {
    exec: { command: ["node", "apps/api/src/features/inventory/healthcheck.ts"] },
    initialDelaySeconds: 180,
    timeoutSeconds: 5,
    periodSeconds: 30,
    failureThreshold: 3,
  },
};
deployment(
  "portal",
  [api, inventory, dash, proxy("portal")],
  [...routes("portal"), ...["api", "inventory", "dashboard"].map(tmpVolume)],
);
// Prometheus scrapes each replica's API port (ScrapeConfig portal-api in infra, bearer
// PROBE_SD_TOKEN); the annotation turns the job on, so older images are never targets.
items.findLast(
  (item) => item.kind === "Deployment" && item.metadata.name === "portal",
).spec.template.metadata.annotations = {
  "hsulab.net/metrics-port": "3001",
};
highlyAvailable("portal");
service("portal", "portal", [{ port: 8080, targetPort: 8080 }], sticky);
// Only the apps gateway agent reaches the API directly (signed config, access state, sign-in codes).
service("portal-api", "portal", [{ port: 3001, targetPort: 3001 }]);

// Apps gateway: *.apps.hsulab.net straight to the node (DNS-only A record), not through the
// Tunnel. Traefik terminates TLS with one Let's Encrypt wildcard certificate (DNS-01 via the
// Cloudflare API, so issuance works before the campus firewall opens 80/443) and serves the
// routes the agent renders from Portal's signed configuration.
const gatewayData = persistent("apps-gateway", "apps-gateway", "1Gi");
const appsTraefik = {
  name: "traefik",
  image: traefikImage,
  args: [
    "--entrypoints.web.address=:8080",
    "--entrypoints.web.http.redirections.entrypoint.to=websecure",
    "--entrypoints.web.http.redirections.entrypoint.scheme=https",
    "--entrypoints.web.http.redirections.entrypoint.permanent=true",
    "--entrypoints.websecure.address=:8443",
    // Visitors connect directly: never trust their X-Forwarded-* headers.
    "--providers.file.directory=/etc/traefik/dynamic",
    "--providers.file.watch=true",
    // Routing changes reach Traefik within a second (the default throttle is 2 s).
    "--providers.providersThrottleDuration=200ms",
    "--certificatesresolvers.letsencrypt.acme.storage=/data/acme.json",
    "--certificatesresolvers.letsencrypt.acme.dnschallenge.provider=cloudflare",
    "--certificatesresolvers.letsencrypt.acme.dnschallenge.resolvers=1.1.1.1:53,1.0.0.1:53",
    "--api.dashboard=false",
    "--ping=true",
    "--ping.entrypoint=web",
    ...accessLogArgs,
  ],
  env: [
    // Static configuration from the environment; the token needs only Zone:DNS:Edit on the zone.
    sec("TRAEFIK_CERTIFICATESRESOLVERS_LETSENCRYPT_ACME_EMAIL", "ACME_EMAIL", "apps-gateway"),
    sec("CF_DNS_API_TOKEN", "CF_DNS_API_TOKEN", "apps-gateway"),
  ],
  ports: [
    { containerPort: 8080, hostPort: 80, protocol: "TCP" },
    { containerPort: 8443, hostPort: 443, protocol: "TCP" },
  ],
  resources: limits("256Mi"),
  securityContext: { ...security, readOnlyRootFilesystem: true },
  readinessProbe: { httpGet: { path: "/ping", port: 8080 }, periodSeconds: 10 },
  volumeMounts: [
    { name: "dynamic", mountPath: "/etc/traefik/dynamic", readOnly: true },
    { name: "data", mountPath: "/data", subPath: "traefik" },
  ],
};
const appsAgent = {
  name: "agent",
  image: images.PORTAL_IMAGE,
  imagePullPolicy: "IfNotPresent",
  command: ["node", "apps/api/src/features/app-routes/gateway-agent.ts"],
  env: [
    env("PORTAL_INTERNAL_URL", `http://portal-api.${ns}.svc.cluster.local:3001`),
    env("GATEWAY_DYNAMIC_FILE", "/etc/traefik/dynamic/apps.yaml"),
    env("GATEWAY_STATE_DIR", "/data"),
    env("GATEWAY_TLS_PROBE", "127.0.0.1:8443"),
    { name: "GATEWAY_AGENT_ID", valueFrom: { fieldRef: { fieldPath: "metadata.name" } } },
    sec("GATEWAY_AGENT_TOKEN", "GATEWAY_AGENT_TOKEN", "apps-gateway"),
    sec("GATEWAY_CONFIG_PUBLIC_KEY", "GATEWAY_CONFIG_PUBLIC_KEY", "apps-gateway"),
    env("PORTAL_PUBLIC_ORIGIN", "https://portal.hsulab.net"),
    {
      name: "GATEWAY_BLOCKED_CIDRS",
      valueFrom: {
        secretKeyRef: { name: "apps-gateway", key: "GATEWAY_BLOCKED_CIDRS", optional: true },
      },
    },
  ],
  // Answers every request's access check (Node uses one core); keep it unthrottled.
  resources: limits("256Mi", "1"),
  securityContext: { ...security, readOnlyRootFilesystem: true },
  livenessProbe: {
    exec: {
      command: [
        "node",
        "-e",
        "fetch('http://127.0.0.1:8081/healthz').then(r=>process.exit(r.status<500||r.status===503?0:1)).catch(()=>process.exit(1))",
      ],
    },
    initialDelaySeconds: 30,
    periodSeconds: 30,
  },
  volumeMounts: [
    { name: "dynamic", mountPath: "/etc/traefik/dynamic" },
    { name: "data", mountPath: "/data", subPath: "agent" },
  ],
};
deployment(
  "apps-gateway",
  [appsTraefik, appsAgent],
  [{ name: "dynamic", emptyDir: { sizeLimit: "16Mi" } }, gatewayData],
);
// hostPorts bind the node: one gateway, replaced (not surged) on rollout.
items.at(-1).spec.strategy = { type: "Recreate" };
items.at(-1).spec.template.spec.securityContext = {
  fsGroup: 1000,
  fsGroupChangePolicy: "OnRootMismatch",
};
// The backup CronJobs (backup.mjs) stage archives on this volume; no pod keeps it mounted.
persistent("backup-export", "backup-export", "64Gi");
deployment(
  "cloudflared",
  [
    {
      name: "cloudflared",
      image:
        "cloudflare/cloudflared:2026.9.3@sha256:072c067d25ccbe61d46e18f0d0723255f2bb5304f7317caa95b27031520ff92c",
      args: [
        "tunnel",
        "--no-autoupdate",
        "--protocol",
        "http2",
        "run",
        "--token-file",
        "/run/secrets/token",
      ],
      resources: limits("128Mi"),
      securityContext: { ...security, readOnlyRootFilesystem: true },
      volumeMounts: [{ name: "tunnel-token", mountPath: "/run/secrets", readOnly: true }],
    },
  ],
  [{ name: "tunnel-token", secret: { secretName: "tunnel-token" } }],
  0,
);
// The address range alone is never authorization: only this namespace's cloudflared pods
// may reach proxy port 8080. API/app ports are absent from every ingress rule.
add(
  "NetworkPolicy",
  "default-deny",
  { spec: { podSelector: {}, policyTypes: ["Ingress", "Egress"] } },
  "networking.k8s.io/v1",
);
const dns = {
  to: [
    {
      namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } },
      podSelector: { matchLabels: { "k8s-app": "kube-dns" } },
    },
  ],
  ports: [
    { protocol: "UDP", port: 53 },
    { protocol: "TCP", port: 53 },
  ],
};
// The cluster's kube-prometheus-stack Prometheus (namespace monitoring).
const prometheusPods = {
  namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "monitoring" } },
  podSelector: {
    matchLabels: {
      "app.kubernetes.io/name": "prometheus",
      "operator.prometheus.io/name": "kube-stack-prometheus-kube-prometheus",
    },
  },
};
for (const project of ["web", "portal"]) {
  add(
    "NetworkPolicy",
    `${project}-app`,
    {
      spec: {
        podSelector: { matchLabels: { app: project } },
        policyTypes: ["Ingress", "Egress"],
        ingress: [
          {
            from: [{ podSelector: { matchLabels: { app: "cloudflared" } } }],
            ports: [{ protocol: "TCP", port: 8080 }],
          },
          ...(project === "portal"
            ? [
                {
                  from: [{ podSelector: { matchLabels: { app: "apps-gateway" } } }],
                  ports: [{ protocol: "TCP", port: 3001 }],
                },
              ]
            : []),
        ],
        egress: [
          dns,
          ...(project === "portal"
            ? [
                {
                  to: [{ ipBlock: { cidr: "10.70.0.46/32" } }],
                  ports: [{ protocol: "TCP", port: 5001 }],
                },
                // 服務狀態 reads probe and cluster metrics (PROMETHEUS_URL).
                { to: [prometheusPods], ports: [{ protocol: "TCP", port: 9090 }] },
              ]
            : []),
          {
            to: [{ podSelector: { matchLabels: { app: `${project}-postgres` } } }],
            ports: [{ protocol: "TCP", port: 5432 }],
          },
          {
            to: [{ podSelector: { matchLabels: { app: `${project}-s3` } } }],
            ports: [{ protocol: "TCP", port: 9000 }],
          },
          {
            to: [
              {
                ipBlock: {
                  cidr: "0.0.0.0/0",
                  except: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
                },
              },
            ],
            ports: [{ protocol: "TCP", port: 443 }],
          },
        ],
      },
    },
    "networking.k8s.io/v1",
  );
  for (const [kind, port] of [
    ["postgres", 5432],
    ["s3", 9000],
  ])
    add(
      "NetworkPolicy",
      `${project}-${kind}`,
      {
        spec: {
          podSelector: { matchLabels: { app: `${project}-${kind}` } },
          policyTypes: ["Ingress"],
          ingress: [
            {
              from: [
                { podSelector: { matchLabels: { app: project } } },
                {
                  podSelector: {
                    matchLabels: { app: project === "web" ? "web-worker" : "portal" },
                  },
                },
                { podSelector: { matchLabels: { app: "backup-export" } } },
              ],
              ports: [{ protocol: "TCP", port }],
            },
          ],
        },
      },
      "networking.k8s.io/v1",
    );
}
// Prometheus reads the probe target list and each replica's /api/v1/internal/metrics (bearer
// PROBE_SD_TOKEN) from the API port only.
add(
  "NetworkPolicy",
  "portal-api-prometheus",
  {
    spec: {
      podSelector: { matchLabels: { app: "portal" } },
      policyTypes: ["Ingress"],
      ingress: [{ from: [prometheusPods], ports: [{ protocol: "TCP", port: 3001 }] }],
    },
  },
  "networking.k8s.io/v1",
);
// Postgres health: the monitoring namespace's postgres-exporter logs in as hsulab_monitor
// (pg_monitor only) on both servers.
add(
  "NetworkPolicy",
  "postgres-monitoring",
  {
    spec: {
      podSelector: {
        matchExpressions: [
          { key: "app", operator: "In", values: ["portal-postgres", "web-postgres"] },
        ],
      },
      policyTypes: ["Ingress"],
      ingress: [
        {
          from: [
            {
              namespaceSelector: {
                matchLabels: { "kubernetes.io/metadata.name": "monitoring" },
              },
              podSelector: {
                matchLabels: { "app.kubernetes.io/name": "postgres-exporter" },
              },
            },
          ],
          ports: [{ protocol: "TCP", port: 5432 }],
        },
      ],
    },
  },
  "networking.k8s.io/v1",
);
// Alertmanager posts 系統告警 to POST /api/v1/internal/alerts (bearer ALERTMANAGER_WEBHOOK_TOKEN,
// accepted on that path only); NetworkPolicy cannot filter paths, so this opens the API port.
add(
  "NetworkPolicy",
  "portal-api-alertmanager",
  {
    spec: {
      podSelector: { matchLabels: { app: "portal" } },
      policyTypes: ["Ingress"],
      ingress: [
        {
          from: [
            {
              namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "monitoring" } },
              podSelector: {
                matchLabels: {
                  "app.kubernetes.io/name": "alertmanager",
                  alertmanager: "kube-stack-prometheus-kube-alertmanager",
                },
              },
            },
          ],
          ports: [{ protocol: "TCP", port: 3001 }],
        },
      ],
    },
  },
  "networking.k8s.io/v1",
);
// Visitors from anywhere on 80/443; out only to DNS, the Portal API, private lab networks
// (Portal and the agent enforce the approved list per route) and HTTPS/DNS for ACME.
add(
  "NetworkPolicy",
  "apps-gateway",
  {
    spec: {
      podSelector: { matchLabels: { app: "apps-gateway" } },
      policyTypes: ["Ingress", "Egress"],
      ingress: [
        {
          from: [{ ipBlock: { cidr: "0.0.0.0/0" } }, { ipBlock: { cidr: "::/0" } }],
          ports: [
            { protocol: "TCP", port: 8080 },
            { protocol: "TCP", port: 8443 },
          ],
        },
      ],
      egress: [
        dns,
        {
          to: [{ podSelector: { matchLabels: { app: "portal" } } }],
          ports: [{ protocol: "TCP", port: 3001 }],
        },
        {
          to: [
            { ipBlock: { cidr: "10.0.0.0/8", except: ["10.42.0.0/16", "10.43.0.0/16"] } },
            { ipBlock: { cidr: "172.16.0.0/12" } },
            { ipBlock: { cidr: "192.168.0.0/16" } },
          ],
        },
        {
          to: [
            {
              ipBlock: {
                cidr: "0.0.0.0/0",
                except: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
              },
            },
          ],
          ports: [
            { protocol: "TCP", port: 443 },
            { protocol: "UDP", port: 53 },
            { protocol: "TCP", port: 53 },
          ],
        },
      ],
    },
  },
  "networking.k8s.io/v1",
);
add(
  "NetworkPolicy",
  "web-worker",
  {
    spec: {
      podSelector: { matchLabels: { app: "web-worker" } },
      policyTypes: ["Egress"],
      egress: [
        dns,
        {
          to: [{ podSelector: { matchLabels: { app: "web-postgres" } } }],
          ports: [{ protocol: "TCP", port: 5432 }],
        },
        // Content-image GC deletes unused objects from the website's own S3 store.
        {
          to: [{ podSelector: { matchLabels: { app: "web-s3" } } }],
          ports: [{ protocol: "TCP", port: 9000 }],
        },
        {
          to: [
            {
              ipBlock: {
                cidr: "0.0.0.0/0",
                except: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
              },
            },
          ],
          ports: [{ protocol: "TCP", port: 443 }],
        },
      ],
    },
  },
  "networking.k8s.io/v1",
);
add(
  "NetworkPolicy",
  "cloudflared",
  {
    spec: {
      podSelector: { matchLabels: { app: "cloudflared" } },
      policyTypes: ["Egress"],
      egress: [
        dns,
        {
          to: [
            { podSelector: { matchLabels: { app: "web" } } },
            { podSelector: { matchLabels: { app: "portal" } } },
          ],
          ports: [{ protocol: "TCP", port: 8080 }],
        },
        { to: [{ ipBlock: { cidr: "10.70.0.46/32" } }], ports: [{ protocol: "TCP", port: 22 }] },
        {
          to: [
            {
              ipBlock: {
                cidr: "0.0.0.0/0",
                except: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
              },
            },
          ],
          ports: [
            { protocol: "TCP", port: 7844 },
            { protocol: "TCP", port: 443 },
          ],
        },
      ],
    },
  },
  "networking.k8s.io/v1",
);
add(
  "NetworkPolicy",
  "backup-export",
  {
    spec: {
      podSelector: { matchLabels: { app: "backup-export" } },
      policyTypes: ["Egress"],
      egress: [
        dns,
        {
          to: [
            { podSelector: { matchLabels: { app: "web-s3" } } },
            { podSelector: { matchLabels: { app: "portal-s3" } } },
            { podSelector: { matchLabels: { app: "web-postgres" } } },
            { podSelector: { matchLabels: { app: "portal-postgres" } } },
          ],
          ports: [
            { protocol: "TCP", port: 9000 },
            { protocol: "TCP", port: 5432 },
          ],
        },
      ],
    },
  },
  "networking.k8s.io/v1",
);
for (const project of ["web", "portal"]) {
  add(
    "NetworkPolicy",
    project + "-migration",
    {
      spec: {
        podSelector: { matchLabels: { app: project + "-migration" } },
        policyTypes: ["Egress"],
        egress: [
          dns,
          {
            to: [{ podSelector: { matchLabels: { app: project + "-postgres" } } }],
            ports: [{ protocol: "TCP", port: 5432 }],
          },
        ],
      },
    },
    "networking.k8s.io/v1",
  );
  add(
    "NetworkPolicy",
    project + "-migration-db",
    {
      spec: {
        podSelector: { matchLabels: { app: project + "-postgres" } },
        policyTypes: ["Ingress"],
        ingress: [
          {
            from: [{ podSelector: { matchLabels: { app: project + "-migration" } } }],
            ports: [{ protocol: "TCP", port: 5432 }],
          },
        ],
      },
    },
    "networking.k8s.io/v1",
  );
}
// The application pods run under Pod Security `restricted` (seccomp RuntimeDefault, non-root).
for (const item of items) {
  if (item.kind === "Deployment" && ["web", "web-worker", "portal"].includes(item.metadata.name))
    item.spec.template.spec.securityContext = podSecurity;
  if (item.kind === "StatefulSet")
    item.spec.template.spec.securityContext = {
      fsGroup: item.metadata.name.endsWith("-postgres") ? 999 : 10001,
      fsGroupChangePolicy: "OnRootMismatch",
    };
}
mkdirSync("deploy/k8s/generated", { recursive: true });
writeFileSync(
  "deploy/k8s/generated/workloads.json",
  JSON.stringify({ apiVersion: "v1", kind: "List", items }, null, 2) + "\n",
);
console.log(`Rendered ${items.length} resources for ${ns}; ingress remains off until cutover.`);
// HsuLab Connect is a separate release project. It is rendered only when its immutable image is
// supplied, so the initial web/Portal manifest above never changes shape because of it.
if (process.env.CONNECT_IMAGE) {
  const connect = connectResources({
    ns,
    image: process.env.CONNECT_IMAGE,
    acmeEmail: process.env.CONNECT_ACME_EMAIL,
  });
  writeFileSync(
    "deploy/k8s/generated/connect.json",
    JSON.stringify({ apiVersion: "v1", kind: "List", items: connect.items }, null, 2) + "\n",
  );
  console.log(`Rendered ${connect.items.length} HsuLab Connect resources.`);
}
