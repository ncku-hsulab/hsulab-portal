// Uses the existing Flux controllers. Apply only these delivery resources.
const namespace = "hsulab-production";
const items = ["hsulab-web", "hsulab-portal", "hsulab-connect"].flatMap((repo) => {
  const name = `${repo}-release`;
  const metadata = { name, namespace };
  return [
    { apiVersion: "v1", kind: "ServiceAccount", metadata, automountServiceAccountToken: false },
    {
      apiVersion: "rbac.authorization.k8s.io/v1",
      kind: "Role",
      metadata,
      rules: [
        { apiGroups: [""], resources: ["configmaps"], verbs: ["get", "list", "watch"] },
        {
          apiGroups: [""],
          resources: ["configmaps"],
          resourceNames: [name],
          verbs: ["patch", "update"],
        },
      ],
    },
    {
      apiVersion: "rbac.authorization.k8s.io/v1",
      kind: "RoleBinding",
      metadata,
      roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: "Role", name },
      subjects: [{ kind: "ServiceAccount", name, namespace }],
    },
    {
      apiVersion: "source.toolkit.fluxcd.io/v1",
      kind: "OCIRepository",
      metadata,
      spec: {
        interval: "1m",
        timeout: "2m",
        url: `oci://ghcr.io/ncku-hsulab/${repo}-release`,
        ref: { tag: "stable" },
        secretRef: { name: "ghcr-pull-secret" },
      },
    },
    {
      apiVersion: "kustomize.toolkit.fluxcd.io/v1",
      kind: "Kustomization",
      metadata,
      spec: {
        interval: "1m",
        retryInterval: "1m",
        timeout: "90m",
        path: "./",
        prune: false,
        deletionPolicy: "Orphan",
        serviceAccountName: name,
        sourceRef: { kind: "OCIRepository", name },
        wait: true,
        healthCheckExprs: [
          {
            apiVersion: "v1",
            kind: "ConfigMap",
            failed:
              "has(metadata.annotations) && 'delivery.hsulab.net/failed' in metadata.annotations && metadata.annotations['delivery.hsulab.net/failed'] == data.releaseID",
            current:
              "has(metadata.annotations) && 'delivery.hsulab.net/deployed' in metadata.annotations && metadata.annotations['delivery.hsulab.net/deployed'] == data.releaseID",
          },
        ],
      },
    },
  ];
});
console.log(JSON.stringify({ apiVersion: "v1", kind: "List", items }, null, 2));
