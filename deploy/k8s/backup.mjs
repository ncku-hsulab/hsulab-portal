const image = process.env.BACKUP_IMAGE;
if (!/^ghcr\.io\/ncku-hsulab\/hsulab-backup@sha256:[a-f0-9]{64}$/.test(image ?? ""))
  throw new Error("An immutable BACKUP_IMAGE is required");
const namespace = "hsulab-production";
const metadata = { name: "hsulab-backup", namespace };
const items = [
  { apiVersion: "v1", kind: "ServiceAccount", metadata },
  {
    apiVersion: "rbac.authorization.k8s.io/v1",
    kind: "Role",
    metadata,
    rules: [
      {
        apiGroups: [""],
        resources: ["secrets"],
        resourceNames: [
          "infra",
          "web-runtime",
          "portal-runtime",
          "tunnel-token",
          "ghcr-pull-secret",
          "backup-target",
          "connect-runtime",
          "connect-portal-bridge",
          "connect-internal-ca",
        ],
        verbs: ["get"],
      },
      {
        apiGroups: [""],
        resources: ["services", "configmaps", "persistentvolumeclaims", "serviceaccounts"],
        verbs: ["get", "list"],
      },
      { apiGroups: ["apps"], resources: ["deployments", "statefulsets"], verbs: ["get", "list"] },
      { apiGroups: ["batch"], resources: ["cronjobs"], verbs: ["get", "list"] },
      { apiGroups: ["networking.k8s.io"], resources: ["networkpolicies"], verbs: ["get", "list"] },
      {
        apiGroups: ["rbac.authorization.k8s.io"],
        resources: ["roles", "rolebindings"],
        verbs: ["get", "list"],
      },
      {
        apiGroups: ["source.toolkit.fluxcd.io"],
        resources: ["ocirepositories"],
        verbs: ["get", "list"],
      },
      {
        apiGroups: ["kustomize.toolkit.fluxcd.io"],
        resources: ["kustomizations"],
        verbs: ["get", "list"],
      },
    ],
  },
  {
    apiVersion: "rbac.authorization.k8s.io/v1",
    kind: "RoleBinding",
    metadata,
    roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "Role", name: metadata.name },
    subjects: [{ kind: "ServiceAccount", ...metadata }],
  },
  {
    apiVersion: "networking.k8s.io/v1",
    kind: "NetworkPolicy",
    metadata,
    spec: {
      podSelector: { matchLabels: { "hsulab.net/task": "backup" } },
      policyTypes: ["Egress"],
      egress: [
        { to: [{ ipBlock: { cidr: "10.70.0.46/32" } }], ports: [{ protocol: "TCP", port: 22 }] },
        { to: [{ ipBlock: { cidr: "10.43.0.1/32" } }], ports: [{ protocol: "TCP", port: 443 }] },
        { to: [{ ipBlock: { cidr: "10.70.50.1/32" } }], ports: [{ protocol: "TCP", port: 6443 }] },
      ],
    },
  },
];
const secretEnv = (name, key, secret = "infra", optional = false) => ({
  name,
  valueFrom: { secretKeyRef: { name: secret, key, ...(optional ? { optional: true } : {}) } },
});
for (const [mode, schedule] of [
  ["daily", "10 19 * * *"],
]) {
  items.push({
    apiVersion: "batch/v1",
    kind: "CronJob",
    metadata: { name: `hsulab-backup-${mode}`, namespace },
    spec: {
      schedule,
      timeZone: "Etc/UTC",
      suspend: true,
      concurrencyPolicy: "Forbid",
      startingDeadlineSeconds: 600,
      successfulJobsHistoryLimit: 1,
      // A failed backup stays visible (KubeJobFailed → 系統告警) for 7 days, not one hour;
      // successful runs are still pruned to the latest by the history limit.
      failedJobsHistoryLimit: 3,
      jobTemplate: {
        spec: {
          backoffLimit: 0,
          activeDeadlineSeconds: 3600,
          ttlSecondsAfterFinished: 7 * 24 * 3600,
          template: {
            metadata: { labels: { app: "backup-export", "hsulab.net/task": "backup" } },
            spec: {
              serviceAccountName: "hsulab-backup",
              // Manual release checkpoints and the scheduled export must not overlap.
              affinity: {
                podAntiAffinity: {
                  requiredDuringSchedulingIgnoredDuringExecution: [{
                    labelSelector: { matchLabels: { app: "backup-export" } },
                    topologyKey: "kubernetes.io/hostname",
                  }],
                },
              },
              nodeSelector: { "kubernetes.io/hostname": "k8s-control-plane" },
              restartPolicy: "Never",
              imagePullSecrets: [{ name: "ghcr-pull-secret" }],
              securityContext: {
                runAsNonRoot: true,
                runAsUser: 1000,
                runAsGroup: 1000,
                fsGroup: 1000,
                fsGroupChangePolicy: "OnRootMismatch",
                seccompProfile: { type: "RuntimeDefault" },
              },
              containers: [
                {
                  name: "backup",
                  image,
                  imagePullPolicy: "IfNotPresent",
                  args: [mode],
                  env: [
                    secretEnv("WEB_DB_PASSWORD", "WEB_DB_PASSWORD"),
                    secretEnv("PORTAL_DB_PASSWORD", "PORTAL_DB_PASSWORD"),
                    // Optional: without connect-runtime the backup skips the connect dump.
                    secretEnv("CONNECT_DB_PASSWORD", "CONNECT_DB_PASSWORD", "connect-runtime", true),
                    secretEnv("WEB_S3_KEY", "S3_ACCESS_KEY_ID"),
                    secretEnv("WEB_S3_SECRET", "S3_SECRET_ACCESS_KEY"),
                    secretEnv("PORTAL_S3_KEY", "PORTAL_S3_ACCESS_KEY_ID"),
                    secretEnv("PORTAL_S3_SECRET", "PORTAL_S3_SECRET_ACCESS_KEY"),
                    secretEnv("BACKUP_USER", "user", "backup-target"),
                    secretEnv("BACKUP_HOST", "host", "backup-target"),
                  ],
                  securityContext: {
                    allowPrivilegeEscalation: false,
                    readOnlyRootFilesystem: true,
                    capabilities: { drop: ["ALL"] },
                  },
                  resources: {
                    requests: { cpu: "25m", memory: "128Mi" },
                    limits: { cpu: "1", memory: "512Mi" },
                  },
                  volumeMounts: [
                    { name: "exports", mountPath: "/exports" },
                    { name: "target", mountPath: "/backup-target", readOnly: true },
                    { name: "base", mountPath: "/backup-base", readOnly: true },
                    { name: "tmp", mountPath: "/tmp" },
                  ],
                },
              ],
              volumes: [
                {
                  name: "exports",
                  emptyDir: { sizeLimit: "4Gi" },
                },
                { name: "target", secret: { secretName: "backup-target", defaultMode: 0o440 } },
                { name: "base", configMap: { name: "backup-base" } },
                { name: "tmp", emptyDir: { sizeLimit: "64Mi" } },
              ],
            },
          },
        },
      },
    },
  });
}
console.log(JSON.stringify({ apiVersion: "v1", kind: "List", items }, null, 2));
