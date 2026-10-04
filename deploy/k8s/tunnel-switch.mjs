import { readFileSync, writeFileSync } from "node:fs";
const mode = process.argv[2];
if (!["maintenance", "k8s", "nas"].includes(mode))
  throw new Error("Usage: tunnel-switch.mjs maintenance|k8s|nas");
const dir = process.env.HSULAB_OPERATOR_SECRETS ?? "secrets/k8s";
const secret = JSON.parse(readFileSync(`${dir}/cloudflare-existing.json`, "utf8")).data;
const account = Buffer.from(secret["cloudflare-account-id"], "base64").toString();
const token = Buffer.from(secret["api-token"], "base64").toString();
const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/cfd_tunnel/b80a2370-5280-4c46-aafc-7489fabb6c82/configurations`;
async function request(method, body) {
  const options = {
    method,
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(15000),
  };
  if (method !== "GET") options.body = JSON.stringify(body);
  const response = await fetch(endpoint, options);
  const value = await response.json();
  if (!response.ok || !value.success) throw new Error(`Tunnel API ${response.status}`);
  return value.result;
}
const current = await request("GET");
const config = structuredClone(current.config);
for (const [host, service] of [
  ["hsulab.net", "web"],
  ["protal.hsulab.net", "portal"],
]) {
  const matches = config.ingress.filter((rule) => rule.hostname === host);
  if (matches.length !== 1) throw new Error(`Expected one existing ${host} route`);
  matches[0].service =
    mode === "maintenance"
      ? "http_status:503"
      : mode === "nas"
        ? "http://traefik:8080"
        : `http://${service}.hsulab-production.svc.cluster.local:8080`;
}
// Never change DNS, the deployment Access rule, WARP routing or unrelated hostnames.
writeFileSync(`${dir}/tunnel-before-${mode}-${Date.now()}.json`, JSON.stringify(current), {
  mode: 0o600,
});
const result = await request("PUT", { config });
console.log({ mode, version: result.version, hosts: ["hsulab.net", "protal.hsulab.net"] });
