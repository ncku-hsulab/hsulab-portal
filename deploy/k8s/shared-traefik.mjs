import { YAML } from "bun";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const namespace = "kube-system";
const agentName = "portal-gateway-agent";
const agentLabels = {
  "app.kubernetes.io/name": agentName,
  "app.kubernetes.io/instance": agentName,
};
const discoveryName = "portal-gateway-ingress-pods";
const dynamicPath = "/etc/traefik/portal-dynamic";
const secret = (name) => ({
  name,
  valueFrom: { secretKeyRef: { name: "apps-gateway", key: name } },
});

/** Prepare replacements for infra GitOps; never call Kubernetes or modify the input tree. */
export function sharedTraefik(base, publicService, image) {
  if (!/^ghcr\.io\/ncku-hsulab\/hsulab-portal@sha256:[a-f0-9]{64}$/.test(image ?? ""))
    throw new Error("An approved immutable Portal agent image is required");
  if (
    base?.apiVersion !== "helm.cattle.io/v1" ||
    base.kind !== "HelmChartConfig" ||
    base.metadata?.namespace !== namespace ||
    base.metadata?.name !== "traefik" ||
    typeof base.spec?.valuesContent !== "string"
  )
    throw new Error("Expected the existing kube-system/traefik HelmChartConfig");
  const labels = publicService?.spec?.selector;
  if (
    publicService?.kind !== "Service" ||
    publicService.metadata?.namespace !== namespace ||
    publicService.metadata?.name !== "traefik-public" ||
    labels?.["app.kubernetes.io/name"] !== "traefik" ||
    labels?.["app.kubernetes.io/instance"] !== "traefik-kube-system"
  )
    throw new Error("Expected the shared Traefik Service's exact pod selector");

  const values = YAML.parse(base.spec.valuesContent);
  if (
    !values?.persistence?.enabled ||
    values.persistence.storageClass !== "synology-iscsi-retain" ||
    values.podSecurityContext?.fsGroup !== 65532 ||
    !values.certificatesResolvers?.letsencrypt?.acme ||
    values.deployment?.replicas !== 1 ||
    values.updateStrategy?.type !== "Recreate"
  )
    throw new Error("Shared ACME storage, fsGroup and single-writer Recreate baseline required");
  if (
    values.providers?.file?.enabled ||
    (values.additionalArguments ?? []).some((arg) =>
      /^--providers\.(?:file(?:\.|=|$)|providersThrottleDuration)/i.test(arg),
    ) ||
    (values.deployment.additionalContainers ?? []).some((item) => item.name === agentName) ||
    (values.deployment.additionalVolumes ?? []).some((item) =>
      item.name.startsWith("portal-gateway-"),
    ) ||
    (values.additionalVolumeMounts ?? []).some((item) => item.mountPath === dynamicPath)
  )
    throw new Error(
      "Existing file provider or gateway integration: review instead of replacing it",
    );

  const dynamic = { name: "portal-gateway-dynamic", mountPath: dynamicPath };
  const agent = {
    name: agentName,
    image,
    imagePullPolicy: "IfNotPresent",
    command: ["node", "apps/api/src/features/app-routes/gateway-agent.ts"],
    env: [
      {
        name: "PORTAL_INTERNAL_URL",
        value: "http://portal-api.hsulab-production.svc.cluster.local:3001",
      },
      { name: "PORTAL_PUBLIC_ORIGIN", value: "https://portal.hsulab.net" },
      { name: "GATEWAY_DYNAMIC_FILE", value: `${dynamicPath}/apps.yaml` },
      { name: "GATEWAY_STATE_DIR", value: "/var/lib/gateway-agent" },
      { name: "GATEWAY_TLS_PROBE", value: "traefik-public.kube-system.svc.cluster.local:443" },
      { name: "GATEWAY_MAINTENANCE_BIND", value: "0.0.0.0" },
      {
        name: "GATEWAY_AUTH_URL",
        value: "http://portal-gateway-agent.kube-system.svc.cluster.local:8082",
      },
      {
        name: "GATEWAY_MAINTENANCE_URL",
        value: "http://portal-gateway-agent.kube-system.svc.cluster.local:8081",
      },
      { name: "GATEWAY_INGRESS_POD_HOST", value: discoveryName + ".kube-system.svc.cluster.local" },
      { name: "GATEWAY_AGENT_ID", valueFrom: { fieldRef: { fieldPath: "metadata.name" } } },
      secret("GATEWAY_AGENT_TOKEN"),
      secret("GATEWAY_CONFIG_PUBLIC_KEY"),
      // Keep aligned with Portal; also block the shared ingress VIP as a route target.
      { name: "GATEWAY_BLOCKED_CIDRS", value: "10.70.50.1/32,10.70.50.100/32" },
    ],
    securityContext: {
      runAsUser: 1000,
      runAsGroup: 65532,
      runAsNonRoot: true,
      allowPrivilegeEscalation: false,
      readOnlyRootFilesystem: true,
      capabilities: { drop: ["ALL"] },
    },
    resources: { requests: { cpu: "25m", memory: "64Mi" }, limits: { cpu: "1", memory: "256Mi" } },
    // Independent pod: process health accepts missing/stale state; protected checks fail closed.
    livenessProbe: {
      exec: {
        command: [
          "node",
          "-e",
          "fetch('http://127.0.0.1:8082/healthz').then(r=>process.exit(r.status===200||r.status===503?0:1)).catch(()=>process.exit(1))",
        ],
      },
      initialDelaySeconds: 30,
      periodSeconds: 30,
    },
    volumeMounts: [dynamic, { name: "portal-gateway-state", mountPath: "/var/lib/gateway-agent" }],
  };
  values.additionalArguments = [
    ...(values.additionalArguments ?? []),
    `--providers.file.directory=${dynamicPath}`,
    "--providers.file.watch=true",
    // Routing changes reach Traefik within a second (the default throttle is 2 s). This applies
    // to every provider of the shared Traefik.
    "--providers.providersThrottleDuration=200ms",
  ];
  values.additionalVolumeMounts = [
    ...(values.additionalVolumeMounts ?? []),
    { ...dynamic, readOnly: true },
  ];
  values.deployment.additionalVolumes = [
    ...(values.deployment.additionalVolumes ?? []),
    { name: dynamic.name, persistentVolumeClaim: { claimName: "portal-gateway-dynamic" } },
  ];
  const pvc = (name) => ({
    apiVersion: "v1",
    kind: "PersistentVolumeClaim",
    metadata: { name, namespace },
    spec: {
      accessModes: ["ReadWriteOnce"],
      storageClassName: "synology-iscsi-retain",
      resources: { requests: { storage: "1Gi" } },
    },
  });
  const peer = (matchLabels) => ({
    namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": namespace } },
    podSelector: { matchLabels },
  });
  return {
    chart: { ...base, spec: { ...base.spec, valuesContent: YAML.stringify(values) } },
    resources: {
      apiVersion: "v1",
      kind: "List",
      items: [
        pvc("portal-gateway-dynamic"),
        pvc("portal-gateway-state"),
        {
          apiVersion: "apps/v1",
          kind: "Deployment",
          metadata: { name: agentName, namespace },
          spec: {
            replicas: 1,
            strategy: { type: "Recreate" },
            selector: { matchLabels: agentLabels },
            template: {
              // Prometheus (ScrapeConfig gateway-agent in infra-wan) scrapes pods carrying this
              // annotation: the agent's own metrics listener, GATEWAY_METRICS_PORT (default 9464).
              metadata: { labels: agentLabels, annotations: { "hsulab.net/metrics-port": "9464" } },
              spec: {
                automountServiceAccountToken: false,
                imagePullSecrets: [{ name: "ghcr-pull-secret" }],
                securityContext: { fsGroup: 65532, fsGroupChangePolicy: "OnRootMismatch" },
                affinity: {
                  podAffinity: {
                    requiredDuringSchedulingIgnoredDuringExecution: [
                      {
                        labelSelector: { matchLabels: { ...labels } },
                        namespaces: [namespace],
                        topologyKey: "kubernetes.io/hostname",
                      },
                    ],
                  },
                },
                containers: [agent],
                volumes: [
                  {
                    name: dynamic.name,
                    persistentVolumeClaim: { claimName: "portal-gateway-dynamic" },
                  },
                  {
                    name: "portal-gateway-state",
                    persistentVolumeClaim: { claimName: "portal-gateway-state" },
                  },
                ],
              },
            },
          },
        },
        {
          apiVersion: "v1",
          kind: "Service",
          metadata: { name: agentName, namespace },
          spec: {
            type: "ClusterIP",
            selector: agentLabels,
            ports: [
              { name: "maintenance", port: 8081, targetPort: 8081, protocol: "TCP" },
              { name: "auth", port: 8082, targetPort: 8082, protocol: "TCP" },
            ],
          },
        },
        {
          apiVersion: "networking.k8s.io/v1",
          kind: "NetworkPolicy",
          metadata: { name: agentName, namespace },
          spec: {
            podSelector: { matchLabels: agentLabels },
            policyTypes: ["Ingress"],
            ingress: [
              {
                from: [peer({ ...labels })],
                ports: [
                  { protocol: "TCP", port: 8081 },
                  { protocol: "TCP", port: 8082 },
                ],
              },
              // 系統告警: the blackbox exporter probes /healthz on the auth port (alert after 2 min).
              {
                from: [
                  {
                    namespaceSelector: {
                      matchLabels: { "kubernetes.io/metadata.name": "monitoring" },
                    },
                    podSelector: {
                      matchLabels: {
                        "app.kubernetes.io/name": "prometheus-blackbox-exporter",
                        "app.kubernetes.io/instance": "blackbox-exporter",
                      },
                    },
                  },
                ],
                ports: [{ protocol: "TCP", port: 8082 }],
              },
              // Prometheus scrapes the metrics listener (Grafana › Services › Gateway).
              {
                from: [
                  {
                    namespaceSelector: {
                      matchLabels: { "kubernetes.io/metadata.name": "monitoring" },
                    },
                    podSelector: { matchLabels: { "app.kubernetes.io/name": "prometheus" } },
                  },
                ],
                ports: [{ protocol: "TCP", port: 9464 }],
              },
            ],
          },
        },
        {
          apiVersion: "v1",
          kind: "Service",
          metadata: { name: "portal-api", namespace: "hsulab-production" },
          spec: {
            type: "ClusterIP",
            selector: { app: "portal" },
            ports: [{ port: 3001, targetPort: 3001, protocol: "TCP" }],
          },
        },
        {
          apiVersion: "networking.k8s.io/v1",
          kind: "NetworkPolicy",
          metadata: { name: "portal-api-gateway-agent", namespace: "hsulab-production" },
          spec: {
            podSelector: { matchLabels: { app: "portal" } },
            policyTypes: ["Ingress"],
            ingress: [
              {
                from: [peer(agentLabels)],
                ports: [{ protocol: "TCP", port: 3001 }],
              },
            ],
          },
        },
      ],
    },
    // Separate review artifact: approve this exact-selector DNS source before any-mode activation.
    discovery: {
      apiVersion: "v1",
      kind: "Service",
      metadata: { name: discoveryName, namespace },
      spec: {
        clusterIP: "None",
        publishNotReadyAddresses: true,
        selector: { ...labels },
        ports: [{ name: "websecure", port: 443, targetPort: "websecure", protocol: "TCP" }],
      },
    },
  };
}

if (import.meta.main) {
  const [infraRoot, image, output, ...extra] = process.argv.slice(2);
  if (!infraRoot || !image || !output || extra.length)
    throw new Error(
      "Usage: bun --no-env-file deploy/k8s/shared-traefik.mjs INFRA_ROOT PORTAL_IMAGE OUTPUT_DIR",
    );
  const directory = join(resolve(infraRoot), "clusters/lab/infrastructure/public-ingress");
  const destination = resolve(output);
  if (destination === resolve(infraRoot) || destination.startsWith(`${resolve(infraRoot)}/`))
    throw new Error("Render outside the infra tree; review before installing into GitOps");
  const result = sharedTraefik(
    YAML.parse(readFileSync(join(directory, "traefik-config.yaml"), "utf8")),
    YAML.parse(readFileSync(join(directory, "service.yaml"), "utf8")),
    image,
  );
  mkdirSync(destination, { recursive: true });
  writeFileSync(join(destination, "traefik-config.yaml"), YAML.stringify(result.chart));
  writeFileSync(join(destination, "gateway-resources.yaml"), YAML.stringify(result.resources));
  writeFileSync(
    join(destination, "ingress-discovery-service.yaml"),
    YAML.stringify(result.discovery),
  );
  console.log(`Prepared shared Traefik integration in ${destination}; nothing applied.`);
}
