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
    assert.ok(
      Object.values(http.routers).every((router) => router.middlewares.includes("https-origin")),
    );
  }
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
  console.log("HTML policies apply to both origins; all proxy logs omit URLs and headers.");
} finally {
  rmSync(root, { recursive: true, force: true });
}
