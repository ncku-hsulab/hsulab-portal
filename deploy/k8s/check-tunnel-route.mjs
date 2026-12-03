import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Reproduce a provider accepting an update while its response is lost. The retry
// must read fresh configuration and preserve changes to unrelated hostnames.
const root = mkdtempSync(join(tmpdir(), "hsulab-tunnel-route-"));
const mock = `#!${process.execPath}
import fs from 'node:fs';
const root = process.env.FIXTURE_ROOT;
const state = JSON.parse(fs.readFileSync(root + '/state.json', 'utf8'));
const args = process.argv.slice(2);
const method = args.includes('-X') ? args[args.indexOf('-X') + 1] : 'GET';
state.calls.push(method);
const write = () => fs.writeFileSync(root + '/state.json', JSON.stringify(state));
let code = 0, status = '200';
if (state.mode === 'denied') { code = 22; status = '403'; }
else if (state.mode === 'exhausted') { code = 28; status = '000'; }
else if (state.mode === 'read-retry' && state.calls.length === 1) { code = 22; status = '503'; }
else if (method === 'PUT') {
 const payload = JSON.parse(fs.readFileSync(args[args.indexOf('--data-binary') + 1].slice(1), 'utf8'));
 assertUnrelated(payload.config, state.config);
 if (['lost-before', 'lost-after'].includes(state.mode) && !state.interrupted) {
  state.interrupted = true;
  if (state.mode === 'lost-after') state.config = payload.config;
  state.config.ingress.find(route => route.hostname === 'other.example').service = 'http://changed:8080';
  code = 28; status = '000';
 } else state.config = payload.config;
}
write();
fs.writeFileSync(args[args.indexOf('-o') + 1], JSON.stringify({ success: code === 0, result: { config: state.config } }));
process.stdout.write(status);
process.exit(code);
function assertUnrelated(next, current) {
 const unrelated = config => JSON.stringify(config.ingress.filter(route => route.hostname !== 'portal.hsulab.net'));
 if (unrelated(next) !== unrelated(current) || next.originRequest.connectTimeout !== current.originRequest.connectTimeout)
  throw new Error('Unrelated tunnel configuration changed');
}
`;
try {
  mkdirSync(join(root, "bin"));
  writeFileSync(join(root, "bin/curl"), mock, { mode: 0o700 });
  writeFileSync(
    join(root, "bin/kubectl"),
    '#!/bin/sh\nif [ "$3 $4 $5" = "get ingressroute hsulab-public" ]; then\n  cat "$FIXTURE_ROOT/ingressroute.json"\nelif [ "$3 $4 $5" = "get ingress hsulab-public" ]; then\n  cat "$FIXTURE_ROOT/ingress.json"\nelse\n  printf "fixture-only" | base64\nfi\n',
    {
      mode: 0o700,
    },
  );
  writeFileSync(join(root, "ingress.json"), "");
  writeFileSync(join(root, "ingressroute.json"), "");
  writeFileSync(join(root, "bin/sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const service = "http://portal.hsulab-production.svc.cluster.local:8080";
  for (const [mode, expected, calls] of [
    ["already", 0, ["GET"]],
    ["normal", 0, ["GET", "PUT"]],
    ["lost-after", 0, ["GET", "PUT", "GET"]],
    ["lost-before", 0, ["GET", "PUT", "GET", "PUT"]],
    ["read-retry", 0, ["GET", "GET", "PUT"]],
    ["denied", 22, ["GET"]],
    ["exhausted", 28, ["GET", "GET", "GET"]],
    ["duplicate", 1, ["GET"]],
  ]) {
    const config = {
      originRequest: { connectTimeout: 15 },
      ingress: [
        {
          hostname: "portal.hsulab.net",
          service: mode === "already" ? service : "http_status:503",
        },
        { hostname: "other.example", service: "http://original:8080" },
        { service: "http_status:404" },
      ],
    };
    if (mode === "duplicate") config.ingress.push({ ...config.ingress[0] });
    writeFileSync(join(root, "state.json"), JSON.stringify({ mode, calls: [], config }));
    const result = spawnSync("bash", ["deploy/k8s/tunnel-route.sh", "portal", "k8s"], {
      encoding: "utf8",
      timeout: 10_000,
      env: { ...process.env, FIXTURE_ROOT: root, PATH: `${root}/bin:${process.env.PATH}` },
    });
    assert.equal(result.status, expected, `${mode}: ${result.stderr}`);
    const state = JSON.parse(readFileSync(join(root, "state.json"), "utf8"));
    assert.deepEqual(state.calls, calls, mode);
    if (expected === 0) assert.equal(state.config.ingress[0].service, service, mode);
  }
  for (const [project, host] of [
    ["portal", "portal.hsulab.net"],
    ["web", "hsulab.net"],
  ]) {
    for (const [port, expected] of [
      [8080, 0],
      [8081, 1],
    ]) {
      writeFileSync(join(root, "state.json"), JSON.stringify({ mode: "denied", calls: [] }));
      writeFileSync(
        join(root, "ingress.json"),
        JSON.stringify({
          spec: {
            ingressClassName: "traefik",
            rules: [
              {
                host,
                http: {
                  paths: [
                    {
                      path: "/",
                      pathType: "Prefix",
                      backend: { service: { name: project, port: { number: port } } },
                    },
                  ],
                },
              },
            ],
          },
        }),
      );
      for (const mode of ["maintenance", "k8s"]) {
        const direct = spawnSync("bash", ["deploy/k8s/tunnel-route.sh", project, mode], {
          encoding: "utf8",
          timeout: 10_000,
          env: { ...process.env, FIXTURE_ROOT: root, PATH: `${root}/bin:${process.env.PATH}` },
        });
        assert.equal(direct.status, expected, direct.stderr);
      }
      assert.deepEqual(JSON.parse(readFileSync(join(root, "state.json"), "utf8")).calls, []);
    }
  }
  // The shared Traefik IngressRoute: maintenance and restore only validate, for both hosts.
  for (const [project, host] of [
    ["portal", "portal.hsulab.net"],
    ["web", "hsulab.net"],
  ]) {
    for (const [service, expected] of [
      [project, 0],
      ["other", 1],
    ]) {
      writeFileSync(join(root, "state.json"), JSON.stringify({ mode: "denied", calls: [] }));
      const rule = (match, name) => ({ kind: "Rule", match, services: [{ name, port: 8080 }] });
      writeFileSync(
        join(root, "ingressroute.json"),
        JSON.stringify({
          spec: {
            routes: [
              rule(`Host(\`${host}\`) && ClientIP(\`173.245.48.0/20\`)`, project),
              rule(`Host(\`${host}\`)`, service),
              rule("Host(`unrelated.example`)", "unrelated"),
            ],
          },
        }),
      );
      for (const mode of ["maintenance", "k8s"]) {
        const direct = spawnSync("bash", ["deploy/k8s/tunnel-route.sh", project, mode], {
          encoding: "utf8",
          timeout: 10_000,
          env: { ...process.env, FIXTURE_ROOT: root, PATH: `${root}/bin:${process.env.PATH}` },
        });
        assert.equal(direct.status, expected, `${host} -> ${service}: ${direct.stderr}`);
      }
      assert.deepEqual(JSON.parse(readFileSync(join(root, "state.json"), "utf8")).calls, []);
    }
  }
  console.log(
    "Direct ingress validates its Service without changing DNS or Tunnel settings. Legacy Tunnel retries preserve unrelated routes.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
