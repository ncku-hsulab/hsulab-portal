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
  assert.ok(!items.some((item) => /^(web|portal)-(postgres|s3)$/.test(item.metadata.name) && ["Service", "StatefulSet"].includes(item.kind)));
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
    if (name === "portal-proxy-routes") {
      assert.equal(
        headers.contentSecurityPolicy,
        "base-uri 'self'; object-src 'none'; frame-ancestors 'none'",
      );
      assert.match(headers.contentSecurityPolicyReportOnly, /script-src 'self'/);
    } else {
      // The website sends its own nonce CSP; a headers middleware here would replace it.
      assert.equal(headers.contentSecurityPolicy, undefined);
      assert.equal(headers.contentSecurityPolicyReportOnly, undefined);
    }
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
      items.find(
        (item) => item.kind === "ConfigMap" && item.metadata.name === "portal-proxy-routes",
      ).data["routes.yaml"],
    );
    const terminal = http.routers.terminal;
    assert.equal(terminal.rule, "Host(`portal.hsulab.net`) && Path(`/terminal.html`)");
    assert.equal(terminal.service, "dashboard");
    assert.ok(terminal.priority > http.routers.dashboard.priority);
    assert.deepEqual(terminal.middlewares, ["tunnel-only", "terminal-origin", "noindex"]);
    const headers = http.middlewares["terminal-origin"].headers;
    const site = http.middlewares["https-origin"].headers;
    for (const key of [
      "contentTypeNosniff",
      "frameDeny",
      "referrerPolicy",
      "stsSeconds",
      "forceSTSHeader",
      "permissionsPolicy",
    ])
      assert.deepEqual(headers[key], site[key], key);
    assert.equal(headers.contentSecurityPolicyReportOnly, undefined);
    assert.equal(headers.customResponseHeaders["Cross-Origin-Opener-Policy"], "same-origin");
    assert.equal(
      headers.contentSecurityPolicy,
      "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self' https://connect.hsulab.net wss://connect.hsulab.net; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
  }
  {
    // Edge rate limits: POSTs to sign-in, mail and push sends only, per visitor address.
    const { http } = JSON.parse(
      items.find(
        (item) => item.kind === "ConfigMap" && item.metadata.name === "portal-proxy-routes",
      ).data["routes.yaml"],
    );
    const limited = Object.entries(http.routers).filter(([, router]) =>
      router.middlewares.some((name) => name.startsWith("limit-")),
    );
    assert.deepEqual(limited.map(([name]) => name).sort(), [
      "limit-send",
      "limit-sign-in",
      "limit-sign-in-oidc",
    ]);
    for (const [name, router] of limited) {
      assert.match(router.rule, /^Host\(`portal\.hsulab\.net`\) && Method\(`POST`\) && \(/, name);
      assert.ok(router.priority > http.routers["gateway-keys"].priority, name);
      assert.deepEqual(router.middlewares.slice(0, 3), ["tunnel-only", "https-origin", "noindex"]);
      const { rateLimit } = http.middlewares[router.middlewares[3]];
      // Loose: a lab behind one address never reaches it (AGENTS: rate-limits-loose).
      assert.ok(rateLimit.average >= 20 && rateLimit.burst >= 2 * rateLimit.average, name);
      assert.equal(rateLimit.period, "1m");
      const strategy = rateLimit.sourceCriterion.ipStrategy;
      assert.equal(strategy.depth, undefined);
      assert.ok(strategy.excludedIPs.includes("173.245.48.0/20"));
      assert.ok(strategy.excludedIPs.includes("2400:cb00::/32"));
      assert.ok(strategy.excludedIPs.every((range) => !range.startsWith("10.")));
    }
    assert.match(http.routers["limit-sign-in"].rule, /PathPrefix\(`\/api\/v1\/auth\/`\)/);
    assert.equal(http.routers["limit-sign-in"].service, "api");
    assert.equal(http.routers["limit-sign-in-oidc"].service, "oidc");
    // Token, device and JWKS endpoints (apps and the CLI) are never limited here.
    for (const [, router] of limited)
      assert.doesNotMatch(router.rule, /\/token|\/device|\/jwks|\/api\/v1\/me`/);
    const web = JSON.parse(
      items.find((item) => item.kind === "ConfigMap" && item.metadata.name === "web-proxy-routes")
        .data["routes.yaml"],
    ).http;
    assert.equal(
      Object.keys(web.middlewares).some((name) => name.startsWith("limit-")),
      false,
    );
  }
  {
    // Pod Security `restricted` for the application pods: non-root, seccomp, read-only root with
    // a /tmp emptyDir per writer, no capabilities, no service account token, resource limits.
    for (const name of ["web", "web-worker", "portal"]) {
      const { spec } = items.find(
        (item) => item.kind === "Deployment" && item.metadata.name === name,
      ).spec.template;
      assert.deepEqual(spec.securityContext, {
        runAsNonRoot: true,
        seccompProfile: { type: "RuntimeDefault" },
      });
      assert.equal(spec.automountServiceAccountToken, false);
      for (const container of spec.containers) {
        const context = container.securityContext;
        assert.equal(context.allowPrivilegeEscalation, false, container.name);
        assert.deepEqual(context.capabilities, { drop: ["ALL"] }, container.name);
        assert.equal(context.readOnlyRootFilesystem, true, container.name);
        assert.equal(context.runAsNonRoot, true, container.name);
        assert.ok(context.runAsUser > 0, container.name);
        assert.ok(container.resources.limits.cpu && container.resources.limits.memory);
        if (container.name === "proxy") {
          assert.equal(container.readinessProbe.tcpSocket.port, 8080);
        } else {
          const tmp = container.volumeMounts.find((mount) => mount.mountPath === "/tmp");
          assert.ok(tmp, container.name);
          assert.ok(spec.volumes.some((volume) => volume.name === tmp.name && volume.emptyDir));
        }
      }
    }
    const namespace = items.find((item) => item.kind === "Namespace").metadata.labels;
    assert.equal(namespace["pod-security.kubernetes.io/warn"], "restricted");
    // The GitHub App key and the Cloudflare token: the inventory container only.
    const portal = items.find(
      (item) => item.kind === "Deployment" && item.metadata.name === "portal",
    ).spec.template.spec.containers;
    const api = portal.find((container) => container.name === "api");
    const inventory = portal.find((container) => container.name === "inventory");
    assert.deepEqual(inventory.readinessProbe.exec.command, inventory.livenessProbe.exec.command);
    for (const key of ["SYNC_GITHUB_PRIVATE_KEY_PEM", "SYNC_CLOUDFLARE_TOKEN"]) {
      assert.equal(
        api.env.some((item) => item.name === key),
        false,
        key,
      );
      assert.equal(
        inventory.env.find((item) => item.name === key).valueFrom.secretKeyRef.name,
        "portal-inventory",
      );
    }
    assert.ok(
      portal.every((container) =>
        (container.envFrom ?? []).every((source) => source.secretRef?.name !== "portal-inventory"),
      ),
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
    .filter((container) => container.image.startsWith("traefik:v3.7.13@sha256:"));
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
  console.log(
    "HTML policies apply to both origins (the website keeps its own CSP); sign-in and send limits; restricted application pods; all proxy logs omit URLs and headers.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
