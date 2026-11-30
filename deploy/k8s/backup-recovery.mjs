import { readFile, writeFile } from "node:fs/promises";
import { request } from "node:https";
import { join } from "node:path";

const directory = process.argv[2];
if (!/^\/exports\/\.partial\.[a-zA-Z0-9]+$/.test(directory ?? ""))
  throw new Error("Invalid private backup staging directory");
const serviceAccount = "/var/run/secrets/kubernetes.io/serviceaccount";
const token = (await readFile(join(serviceAccount, "token"), "utf8")).trim();
const ca = await readFile(join(serviceAccount, "ca.crt"));
const origin = `https://${process.env.KUBERNETES_SERVICE_HOST}:${process.env.KUBERNETES_SERVICE_PORT_HTTPS}`;
const namespace = "hsulab-production";
const get = (path, allowMissing = false) =>
  new Promise((resolve, reject) => {
    const req = request(
      origin + path,
      { ca, headers: { authorization: `Bearer ${token}` }, timeout: 30000 },
      (response) => {
        if (allowMissing && response.statusCode === 404) {
          response.resume();
          resolve(null);
          return;
        }
        if (response.statusCode !== 200) {
          response.resume();
          reject(new Error(`Backup API read failed: ${path} (${response.statusCode})`));
          return;
        }
        const chunks = [];
        let size = 0;
        response.on("data", (chunk) => {
          size += chunk.length;
          if (size > 32 * 1024 * 1024) req.destroy(new Error("Backup API response too large"));
          else chunks.push(chunk);
        });
        response.on("error", reject);
        response.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            reject(new Error(`Invalid backup API response: ${path}`));
          }
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("Backup API deadline exceeded")));
    req.on("error", reject);
    req.end();
  });
const clean = (value) => {
  delete value.status;
  for (const key of ["managedFields", "resourceVersion", "uid", "creationTimestamp", "generation"])
    delete value.metadata[key];
  delete value.metadata.annotations?.["kubectl.kubernetes.io/last-applied-configuration"];
  return value;
};
const base = JSON.parse(await readFile("/backup-base/workloads.json", "utf8"));
const items = base.items.filter((item) => ["PersistentVolume", "Namespace"].includes(item.kind));
for (const group of [
  "/api/v1",
  "/apis/apps/v1",
  "/apis/networking.k8s.io/v1",
  "/apis/batch/v1",
  "/apis/rbac.authorization.k8s.io/v1",
  "/apis/source.toolkit.fluxcd.io/v1",
  "/apis/kustomize.toolkit.fluxcd.io/v1",
]) {
  const resources = {
    "/api/v1": ["services", "configmaps", "persistentvolumeclaims", "serviceaccounts"],
    "/apis/apps/v1": ["deployments", "statefulsets"],
    "/apis/networking.k8s.io/v1": ["networkpolicies"],
    "/apis/batch/v1": ["cronjobs"],
    "/apis/rbac.authorization.k8s.io/v1": ["roles", "rolebindings"],
    "/apis/source.toolkit.fluxcd.io/v1": ["ocirepositories"],
    "/apis/kustomize.toolkit.fluxcd.io/v1": ["kustomizations"],
  }[group];
  for (const resource of resources) {
    const list = await get(`${group}/namespaces/${namespace}/${resource}`);
    // Raw Kubernetes list items omit TypeMeta; restore files still need it.
    items.push(
      ...list.items.map((item) =>
        clean({ apiVersion: list.apiVersion, kind: list.kind.replace(/List$/, ""), ...item }),
      ),
    );
  }
}
const usesTunnelToken = items.some(
  (item) =>
    item.kind === "Deployment" &&
    item.spec.template.spec.volumes?.some((volume) => volume.secret?.secretName === "tunnel-token"),
);
const secrets = [];
for (const name of [
  "infra",
  "web-runtime",
  "portal-runtime",
  "tunnel-token",
  "ghcr-pull-secret",
  "backup-target",
  "connect-runtime",
  "connect-portal-bridge",
  "connect-internal-ca",
]) {
  // tunnel-token and the Connect Secrets are optional: their absence is recorded, not fatal.
  const optional = (name === "tunnel-token" && !usesTunnelToken) || name.startsWith("connect-");
  const secret = await get(`/api/v1/namespaces/${namespace}/secrets/${name}`, optional);
  if (secret) secrets.push(clean(secret));
}
await writeFile(
  join(directory, "runtime-secrets.json"),
  JSON.stringify({ apiVersion: "v1", kind: "List", items: secrets }),
  { mode: 0o600 },
);
await writeFile(
  join(directory, "workloads.json"),
  JSON.stringify({ apiVersion: "v1", kind: "List", items }),
  { mode: 0o600 },
);
const containers = (name) =>
  items.find((item) => item.kind === "Deployment" && item.metadata.name === name).spec.template.spec
    .containers;
await writeFile(
  join(directory, "images.env"),
  `WEB_IMAGE=${containers("web").find((item) => item.name === "app").image}\nPORTAL_IMAGE=${containers("portal").find((item) => item.name === "api").image}\nDASHBOARD_IMAGE=${containers("portal").find((item) => item.name === "dashboard").image}\n`,
  { mode: 0o600 },
);
