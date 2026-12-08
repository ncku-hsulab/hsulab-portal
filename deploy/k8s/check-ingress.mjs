import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Render only in a disposable directory; this check never contacts Kubernetes.
const root = mkdtempSync(join(tmpdir(), "hsulab-ingress-"));
try {
  const result = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./render.mjs", import.meta.url))],
    {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        ...Object.fromEntries(
          ["WEB", "PORTAL", "DASHBOARD"].map((name, index) => [
            `${name}_IMAGE`,
            `ghcr.io/ncku-hsulab/${["hsulab-web", "hsulab-portal", "hsulab-portal-dashboard"][index]}@sha256:${"a".repeat(64)}`,
          ]),
        ),
      },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  const { items } = JSON.parse(
    readFileSync(join(root, "deploy/k8s/generated/workloads.json"), "utf8"),
  );
  for (const name of ["web-proxy-routes", "portal-proxy-routes"]) {
    const { http } = JSON.parse(
      items.find((item) => item.kind === "ConfigMap" && item.metadata.name === name).data[
        "routes.yaml"
      ],
    );
    const headers = http.middlewares["https-origin"].headers;
    assert.equal(headers.contentTypeNosniff, true);
    assert.equal(headers.frameDeny, true);
    assert.equal(headers.referrerPolicy, "no-referrer");
    assert.equal(headers.forceSTSHeader, true);
    assert.equal(headers.stsSeconds, 86400);
    assert.equal(headers.permissionsPolicy, "camera=(), microphone=(), geolocation=()");
    assert.equal(
      headers.contentSecurityPolicy,
      "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
    );
    assert.match(headers.contentSecurityPolicyReportOnly, /script-src 'self'/);
    // Every router carries the site headers, except the web terminal's document, which carries
    // the same headers with its own enforced CSP and COOP (PROTOCOL.md 12.8).
    assert.ok(
      Object.entries(http.routers).every(([name, router]) =>
        router.middlewares.includes(name === "terminal" ? "terminal-origin" : "https-origin"),
      ),
    );
  }
  {
    const { http } = JSON.parse(
      items.find((item) => item.kind === "ConfigMap" && item.metadata.name === "portal-proxy-routes")
        .data["routes.yaml"],
    );
    const terminal = http.routers.terminal;
    assert.equal(terminal.rule, "Host(`portal.hsulab.net`) && Path(`/terminal.html`)");
    assert.equal(terminal.service, "dashboard");
    assert.ok(terminal.priority > http.routers.dashboard.priority);
    assert.deepEqual(terminal.middlewares, ["tunnel-only", "terminal-origin", "noindex"]);
    const headers = http.middlewares["terminal-origin"].headers;
    const site = http.middlewares["https-origin"].headers;
    for (const key of ["contentTypeNosniff", "frameDeny", "referrerPolicy", "stsSeconds", "forceSTSHeader", "permissionsPolicy"])
      assert.deepEqual(headers[key], site[key], key);
    assert.equal(headers.contentSecurityPolicyReportOnly, undefined);
    assert.equal(headers.customResponseHeaders["Cross-Origin-Opener-Policy"], "same-origin");
    assert.equal(
      headers.contentSecurityPolicy,
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://connect.hsulab.net wss://connect.hsulab.net; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  }
  // The gateway identity key set reaches the API, not the OIDC listener's /.well-known/ prefix.
  const portalRouters = JSON.parse(
    items.find((item) => item.kind === "ConfigMap" && item.metadata.name === "portal-proxy-routes")
      .data["routes.yaml"],
  ).http.routers;
  assert.equal(portalRouters["gateway-keys"].service, "api");
  assert.ok(portalRouters["gateway-keys"].priority > portalRouters.oidc.priority);
  assert.match(
    portalRouters["gateway-keys"].rule,
    /Path\(`\/\.well-known\/hsulab-gateway-keys\.json`\)/,
  );
  assert.match(
    portalRouters["gateway-keys"].rule,
    /Path\(`\/\.well-known\/connect-token-keys\.json`\)/,
  );
  const proxies = items
    .filter((item) => item.kind === "Deployment")
    .flatMap((item) => item.spec.template.spec.containers)
    .filter((container) => container.image === "traefik:v3.7.13");
  assert.equal(proxies.length, 3);
  for (const { args } of proxies) {
    assert.ok(args.includes("--accesslog.fields.defaultmode=drop"));
    assert.ok(args.includes("--accesslog.fields.headers.defaultmode=drop"));
    const fields = args.filter((arg) => arg.startsWith("--accesslog.fields.names."));
    assert.deepEqual(
      fields,
      [
        "StartUTC",
        "RouterName",
        "ServiceName",
        "RequestMethod",
        "DownstreamStatus",
        "Duration",
        "RetryAttempts",
      ].map((name) => `--accesslog.fields.names.${name}=keep`),
    );
  }
  // Prometheus: only its own pods in `monitoring`, only the API port; Portal egress to 9090 only.
  const policy = (name) =>
    items.find((item) => item.kind === "NetworkPolicy" && item.metadata.name === name).spec;
  const prometheus = {
    namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "monitoring" } },
    podSelector: {
      matchLabels: {
        "app.kubernetes.io/name": "prometheus",
        "operator.prometheus.io/name": "kube-stack-prometheus-kube-prometheus",
      },
    },
  };
  assert.deepEqual(policy("portal-api-prometheus"), {
    podSelector: { matchLabels: { app: "portal" } },
    policyTypes: ["Ingress"],
    ingress: [{ from: [prometheus], ports: [{ protocol: "TCP", port: 3001 }] }],
  });
  const toMonitoring = (name) =>
    policy(name).egress.filter(
      (rule) =>
        rule.to?.[0]?.namespaceSelector?.matchLabels["kubernetes.io/metadata.name"] ===
        "monitoring",
    );
  assert.deepEqual(toMonitoring("portal-app"), [
    { to: [prometheus], ports: [{ protocol: "TCP", port: 9090 }] },
  ]);
  assert.deepEqual(toMonitoring("web-app"), [], "the website does not reach Prometheus");
  console.log("HTML policies apply to both origins; all proxy logs omit URLs and headers.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
