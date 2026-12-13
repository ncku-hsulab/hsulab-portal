// Render the two private ingress processes as a standalone Kubernetes List.
// Use connect-relay-udp's ClusterIP for RELAY_CLUSTER_IP. The TCP listener
// requires Traefik's PROXY header. Use direct QUIC and keep the TLS name.
import { isIPv4 } from "node:net";

const image = process.env.CONNECT_IMAGE;
const relayIP = process.env.RELAY_CLUSTER_IP;
if (!/^ghcr\.io\/ncku-hsulab\/hsulab-connect@sha256:[a-f0-9]{64}$/.test(image ?? ""))
  throw new Error("Immutable CONNECT_IMAGE required");
if (!isIPv4(relayIP)) throw new Error("RELAY_CLUSTER_IP must be the relay Service IPv4 address");

const namespace = "hsulab-production";
const labels = { "app.kubernetes.io/part-of": "hsulab" };
const relayHost = "relay.hsulab.net";
const portalHost = "portal.hsulab.net";
const roles = [
  { kind: "gateway", name: "connect-gateway", port: 8080 },
  { kind: "web-terminal", name: "connect-web-terminal", port: 8090 },
];
const items = [];
const selector = (app) => ({ matchLabels: { app } });
const kubeSystem = { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } };
const tcp = (port) => ({ protocol: "TCP", port });
const udp = (port) => ({ protocol: "UDP", port });
const env = (key, value) => ({ name: `CONNECT_EDGE_${key}`, value });
const metadata = (name) => ({ name, namespace, labels });
const secretVolume = (name, secretName, keys) => ({
  name,
  secret: { secretName, defaultMode: 0o440, items: keys.map((key) => ({ key, path: key })) },
});
const policy = (name, app, rules) =>
  items.push({
    apiVersion: "networking.k8s.io/v1",
    kind: "NetworkPolicy",
    metadata: metadata(name),
    spec: {
      podSelector: selector(app),
      policyTypes: rules.egress ? ["Ingress", "Egress"] : ["Ingress"],
      ...rules,
    },
  });

// Both the gateway forwardAuth route and the browser WebSocket originate
// from the same shared Traefik deployment. Neither port accepts other pods.
const traefik = {
  namespaceSelector: kubeSystem,
  podSelector: {
    matchLabels: {
      "app.kubernetes.io/name": "traefik",
      "app.kubernetes.io/instance": "traefik-kube-system",
    },
  },
};
const egress = [
  {
    to: [{ namespaceSelector: kubeSystem, podSelector: { matchLabels: { "k8s-app": "kube-dns" } } }],
    ports: [udp(53), tcp(53)],
  },
  { to: [{ podSelector: selector("connect-api") }], ports: [tcp(8081)] },
  { to: [{ podSelector: selector("connect-relay") }], ports: [udp(443)] },
  // Portal's signing keys are fetched from its public HTTPS origin, as in connect-api.
  {
    to: [{ ipBlock: { cidr: "0.0.0.0/0", except: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"] } }],
    ports: [tcp(443)],
  },
];
const from = roles.map(({ name }) => ({ podSelector: selector(name) }));
policy("connect-api-from-edges", "connect-api", { ingress: [{ from, ports: [tcp(8081)] }] });
policy("connect-relay-from-edges", "connect-relay", { ingress: [{ from, ports: [udp(443)] }] });

for (const { kind, name, port } of roles) {
  policy(name, name, { ingress: [{ from: [traefik], ports: [tcp(port)] }], egress });
  items.push({
    apiVersion: "apps/v1",
    kind: "Deployment",
    metadata: metadata(name),
    spec: {
      replicas: 1,
      revisionHistoryLimit: 3,
      // Only one carrier may claim this ingress identity at a time.
      strategy: { type: "Recreate" },
      selector: selector(name),
      template: {
        metadata: { labels: { app: name, ...labels } },
        spec: {
          nodeSelector: { "kubernetes.io/hostname": "k8s-control-plane" },
          imagePullSecrets: [{ name: "ghcr-pull-secret" }],
          automountServiceAccountToken: false,
          hostAliases: [{ ip: relayIP, hostnames: [relayHost] }],
          securityContext: { seccompProfile: { type: "RuntimeDefault" }, fsGroup: 65532 },
          containers: [
            {
              name: "edge",
              image,
              imagePullPolicy: "IfNotPresent",
              command: ["/usr/local/bin/hsulab-edge"],
              env: [
                env("KIND", kind),
                env("LISTEN", `:${port}`),
                env("PORTAL_ORIGIN", `https://${portalHost}`),
                env("RP_ID", portalHost),
                env("RELAY_HOST", relayHost),
                env("API_ORIGIN", "https://connect-api:8081"),
                env("API_CA", "/tls/ca/ca.crt"),
                env("CERT", "/tls/client/tls.crt"),
                env("KEY", "/tls/client/tls.key"),
              ],
              ports: [{ name: "http", containerPort: port, protocol: "TCP" }],
              // The listener closes while the carrier reconnects. Do not restart the pod on upstream outages.
              readinessProbe: { tcpSocket: { port: "http" }, periodSeconds: 5, failureThreshold: 1 },
              resources: {
                requests: { cpu: "100m", memory: "128Mi" },
                limits: { cpu: "2", memory: kind === "gateway" ? "2Gi" : "1Gi" },
              },
              securityContext: {
                runAsNonRoot: true,
                runAsUser: 65532,
                runAsGroup: 65532,
                allowPrivilegeEscalation: false,
                readOnlyRootFilesystem: true,
                capabilities: { drop: ["ALL"] },
              },
              volumeMounts: [
                { name: "client", mountPath: "/tls/client", readOnly: true },
                { name: "internal-ca", mountPath: "/tls/ca", readOnly: true },
              ],
            },
          ],
          volumes: [
            secretVolume("client", name, ["tls.crt", "tls.key"]),
            secretVolume("internal-ca", "connect-internal-ca", ["ca.crt"]),
          ],
        },
      },
    },
  });
}

process.stdout.write(JSON.stringify({ apiVersion: "v1", kind: "List", items }) + "\n");
