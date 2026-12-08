import assert from "node:assert/strict";
import test from "node:test";
import { YAML } from "bun";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { sharedTraefik } from "./shared-traefik.mjs";

const image = `ghcr.io/ncku-hsulab/hsulab-portal@sha256:${"a".repeat(64)}`;
const values = {
  deployment: {
    replicas: 1,
    additionalContainers: [{ name: "retained-sidecar", image: "retained" }],
  },
  updateStrategy: { type: "Recreate" },
  podSecurityContext: { fsGroup: 65532 },
  persistence: { enabled: true, storageClass: "synology-iscsi-retain", size: "1Gi" },
  env: [
    {
      name: "CF_DNS_API_TOKEN",
      valueFrom: { secretKeyRef: { name: "traefik-acme-cloudflare", key: "api-token" } },
    },
  ],
  certificatesResolvers: {
    letsencrypt: { acme: { storage: "/data/acme.json", dnsChallenge: { provider: "cloudflare" } } },
  },
  ports: {
    web: { port: 8000 },
    websecure: { port: 8443, forwardedHeaders: { trustedIPs: ["192.0.2.0/24"] } },
  },
  providers: { kubernetesCRD: { enabled: true }, kubernetesIngress: { enabled: true } },
  additionalArguments: ["--accesslog.fields.defaultmode=drop"],
  additionalVolumeMounts: [{ name: "retained", mountPath: "/retained" }],
};
const base = {
  apiVersion: "helm.cattle.io/v1",
  kind: "HelmChartConfig",
  metadata: { name: "traefik", namespace: "kube-system" },
  spec: { valuesContent: YAML.stringify(values) },
};
const service = {
  kind: "Service",
  metadata: { name: "traefik-public", namespace: "kube-system" },
  spec: {
    selector: {
      "app.kubernetes.io/name": "traefik",
      "app.kubernetes.io/instance": "traefik-kube-system",
    },
  },
};

test("isolates the agent pod and preserves shared Traefik health, providers, ports and placement", () => {
  const before = structuredClone(base);
  const { chart, resources, discovery } = sharedTraefik(base, service, image);
  assert.deepEqual(base, before);
  const rendered = YAML.parse(chart.spec.valuesContent);
  for (const key of [
    "ports",
    "env",
    "providers",
    "certificatesResolvers",
    "persistence",
    "podSecurityContext",
    "updateStrategy",
  ])
    assert.deepEqual(rendered[key], values[key]);
  assert.deepEqual(
    rendered.deployment.additionalContainers,
    values.deployment.additionalContainers,
  );
  const deployment = resources.items.find((item) => item.kind === "Deployment");
  const pod = deployment.spec.template.spec;
  const agent = pod.containers[0];
  assert.equal(pod.containers.length, 1);
  assert.equal(agent.image, image);
  assert.equal(pod.automountServiceAccountToken, false);
  assert.equal(pod.nodeSelector, undefined);
  assert.equal(pod.securityContext.fsGroup, agent.securityContext.runAsGroup);
  assert.deepEqual(pod.affinity.podAffinity.requiredDuringSchedulingIgnoredDuringExecution, [
    {
      labelSelector: { matchLabels: service.spec.selector },
      namespaces: ["kube-system"],
      topologyKey: "kubernetes.io/hostname",
    },
  ]);
  // Routing changes reach the shared Traefik within a second.
  assert.ok(rendered.additionalArguments.includes("--providers.providersThrottleDuration=200ms"));
  const readMount = rendered.additionalVolumeMounts.at(-1);
  const readVolume = rendered.deployment.additionalVolumes.at(-1);
  assert.ok(readMount.readOnly);
  assert.equal(readMount.name, readVolume.name);
  const writeVolume = pod.volumes.find((volume) => volume.name === readMount.name);
  assert.deepEqual(writeVolume, readVolume);
  assert.ok(!agent.volumeMounts.some((mount) => mount.mountPath === "/data"));
  assert.ok(
    !rendered.deployment.additionalVolumes.some((volume) => volume.name === "portal-gateway-state"),
  );
  assert.ok(!YAML.stringify({ chart, resources }).includes("hostPort:"));
  const env = Object.fromEntries(
    agent.env.filter((item) => "value" in item).map((item) => [item.name, item.value]),
  );
  assert.equal(
    env.GATEWAY_AUTH_URL,
    "http://portal-gateway-agent.kube-system.svc.cluster.local:8082",
  );
  assert.equal(env.GATEWAY_MAINTENANCE_BIND, "0.0.0.0");
  assert.equal(env.GATEWAY_TLS_PROBE, "traefik-public.kube-system.svc.cluster.local:443");
  assert.equal(
    env.GATEWAY_INGRESS_POD_HOST,
    discovery.metadata.name + ".kube-system.svc.cluster.local",
  );
  assert.deepEqual(discovery.spec.selector, service.spec.selector);
  assert.equal(discovery.spec.clusterIP, "None");
  assert.equal(discovery.spec.publishNotReadyAddresses, true);
  const agentService = resources.items.find(
    (item) => item.kind === "Service" && item.metadata.name === deployment.metadata.name,
  );
  assert.equal(agentService.spec.type, "ClusterIP");
  assert.deepEqual(agentService.spec.selector, deployment.spec.selector.matchLabels);
  assert.deepEqual(
    agentService.spec.ports.map((port) => port.port),
    [8081, 8082],
  );
  const policies = resources.items.filter((item) => item.kind === "NetworkPolicy");
  const agentPolicy = policies.find((item) => item.metadata.namespace === "kube-system");
  const apiPolicy = policies.find((item) => item.metadata.namespace === "hsulab-production");
  assert.deepEqual(agentPolicy.spec.ingress[0].from, [
    {
      namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } },
      podSelector: { matchLabels: service.spec.selector },
    },
  ]);
  assert.deepEqual(
    agentPolicy.spec.ingress[0].ports.map((port) => port.port),
    [8081, 8082],
  );
  // Monitoring reaches the auth port (its /healthz) from the blackbox exporter, and the metrics
  // port from Prometheus; nothing else.
  assert.equal(agentPolicy.spec.ingress.length, 3);
  assert.equal(
    agentPolicy.spec.ingress[1].from[0].podSelector.matchLabels["app.kubernetes.io/name"],
    "prometheus-blackbox-exporter",
  );
  assert.deepEqual(
    agentPolicy.spec.ingress[1].ports.map((port) => port.port),
    [8082],
  );
  assert.equal(
    agentPolicy.spec.ingress[2].from[0].podSelector.matchLabels["app.kubernetes.io/name"],
    "prometheus",
  );
  assert.deepEqual(
    agentPolicy.spec.ingress[2].ports.map((port) => port.port),
    [9464],
  );
  assert.deepEqual(
    apiPolicy.spec.ingress[0].from[0].podSelector.matchLabels,
    deployment.spec.selector.matchLabels,
  );
  assert.equal(apiPolicy.spec.ingress[0].ports[0].port, 3001);
  assert.equal(resources.items.filter((item) => item.kind === "PersistentVolumeClaim").length, 2);
  assert.ok(
    resources.items
      .filter((item) => item.kind === "PersistentVolumeClaim")
      .every((item) => item.spec.accessModes[0] === "ReadWriteOnce"),
  );
});

test("rejects mutable images, wrong target and conflicting file-provider ownership", () => {
  for (const bad of [
    undefined,
    "ghcr.io/ncku-hsulab/hsulab-portal:latest",
    image.replace("hsulab-portal@", "hsulab-web@"),
  ])
    assert.throws(() => sharedTraefik(base, service, bad), /immutable/);
  assert.throws(
    () =>
      sharedTraefik(
        base,
        { ...service, spec: { selector: { "app.kubernetes.io/name": "traefik" } } },
        image,
      ),
    /selector/,
  );
  for (const patch of [
    { providers: { file: { enabled: true } } },
    { additionalArguments: ["--providers.file.filename=/existing.yaml"] },
    { additionalArguments: ["--providers.providersThrottleDuration=2s"] },
    { podSecurityContext: { fsGroup: 1000 } },
  ])
    assert.throws(() =>
      sharedTraefik(
        { ...base, spec: { valuesContent: YAML.stringify({ ...values, ...patch }) } },
        service,
        image,
      ),
    );
  assert.throws(
    () => sharedTraefik(sharedTraefik(base, service, image).chart, service, image),
    /Existing file provider/,
  );
});

test("CLI emits reviewable manifests outside infra and refuses unsafe input", () => {
  const root = mkdtempSync(join(tmpdir(), "shared-traefik-"));
  try {
    const infra = join(root, "infra");
    const directory = join(infra, "clusters/lab/infrastructure/public-ingress");
    mkdirSync(directory, { recursive: true });
    const input = YAML.stringify(base);
    writeFileSync(join(directory, "traefik-config.yaml"), input);
    writeFileSync(join(directory, "service.yaml"), YAML.stringify(service));
    const run = (digest, output) =>
      spawnSync(
        process.execPath,
        [
          "--no-env-file",
          fileURLToPath(new URL("./shared-traefik.mjs", import.meta.url)),
          infra,
          digest,
          output,
        ],
        {
          env: { PATH: "/usr/bin:/bin" },
          encoding: "utf8",
        },
      );
    const output = join(root, "prepared");
    assert.equal(run(image, output).status, 0);
    assert.equal(
      YAML.parse(readFileSync(join(output, "traefik-config.yaml"), "utf8")).kind,
      "HelmChartConfig",
    );
    assert.equal(
      YAML.parse(readFileSync(join(output, "gateway-resources.yaml"), "utf8")).items.length,
      7,
    );
    assert.equal(readFileSync(join(directory, "traefik-config.yaml"), "utf8"), input);
    assert.notEqual(run(image, directory).status, 0);
    assert.notEqual(run("latest", join(root, "invalid")).status, 0);
    assert.equal(existsSync(join(root, "invalid")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test(
  "offline installed-chart rendering preserves the shared proxy and selects its exact pod labels",
  { skip: !process.env.SHARED_TRAEFIK_CHART },
  () => {
    const directory = join(
      process.env.SHARED_TRAEFIK_INFRA,
      "clusters/lab/infrastructure/public-ingress",
    );
    const current = YAML.parse(readFileSync(join(directory, "traefik-config.yaml"), "utf8"));
    const publicService = YAML.parse(readFileSync(join(directory, "service.yaml"), "utf8"));
    const prepared = sharedTraefik(current, publicService, image);
    const render = (config) => {
      const reply = spawnSync(
        process.env.SHARED_TRAEFIK_HELM,
        [
          "template",
          "traefik",
          process.env.SHARED_TRAEFIK_CHART,
          "--namespace",
          "kube-system",
          "--values",
          "-",
        ],
        {
          input: config.spec.valuesContent,
          encoding: "utf8",
          env: { PATH: "/usr/bin:/bin", KUBECONFIG: "/dev/null" },
        },
      );
      assert.equal(reply.status, 0, reply.stderr);
      return reply.stdout
        .split(/^---\s*$/m)
        .filter((document) => document.trim())
        .map((document) => YAML.parse(document))
        .find((item) => item?.kind === "Deployment");
    };
    const old = render(current).spec.template;
    const next = render(prepared.chart).spec.template;
    for (const [key, value] of Object.entries(publicService.spec.selector))
      assert.equal(next.metadata.labels[key], value);
    assert.equal(next.spec.containers.length, old.spec.containers.length);
    const proxy = structuredClone(next.spec.containers.find((item) => item.name === "traefik"));
    proxy.args = proxy.args.filter(
      (arg) =>
        !arg.startsWith("--providers.file.") &&
        arg !== "--providers.providersThrottleDuration=200ms",
    );
    proxy.volumeMounts = proxy.volumeMounts.filter(
      (mount) => mount.name !== "portal-gateway-dynamic",
    );
    assert.deepEqual(
      proxy,
      old.spec.containers.find((item) => item.name === "traefik"),
    );
    assert.ok(!next.spec.containers.some((item) => item.name === "portal-gateway-agent"));
    assert.deepEqual(next.spec.affinity, old.spec.affinity);
    assert.deepEqual(next.spec.nodeSelector, old.spec.nodeSelector);
    assert.deepEqual(
      next.spec.volumes.filter((volume) => !volume.name.startsWith("portal-gateway-")),
      old.spec.volumes,
    );
  },
);
