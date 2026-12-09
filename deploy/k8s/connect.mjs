// HsuLab Connect resources for the hsulab-production namespace (project `connect`).
//
// Non-secret manifests only. Every Secret is referenced by name and created by the operator
// (see the "HsuLab Connect" runbook in README.md). Nothing here contains key material.
//
// Topology (docs/PROTOCOL.md sections 7-9):
//   public HTTPS  connect.hsulab.net -> apps-wan Traefik (HTTP router) -> connect-api:8080
//   public TLS    relay.hsulab.net   -> apps-wan Traefik (SNI passthrough) -> connect-relay-tcp:443
//   public WSS    connect.hsulab.net/v1/browser -> apps-wan Traefik -> connect-relay-browser:8090
//                 (web terminal, PROTOCOL.md 12.8: Noise end to end, Traefik sees ciphertext only)
//   public WSS    connect.hsulab.net/v1/tunnel -> apps-wan Traefik -> connect-relay-tunnel:8091
//                 (WebSocket tunnel for TLS-inspecting proxies, PROTOCOL.md 8.1a: the relay's TLS 1.3 with
//                 the client certificate runs inside the WebSocket; Traefik sees ciphertext only)
//   QUIC          UDP 443 on VIP 10.70.50.102 (kube-vip-public, watching all namespaces; only
//                 connect-relay-udp may be written) -> connect-relay-udp -> connect-relay:443
//   gateway       X-HsuLab-Route HTTP -> connect-relay-traefik:8080 (kube-system Traefik only)
//   internal      connect-api <-> connect-relay over mTLS (feed 8081, relay API 8443)
//   database      connect-api / connect-migration -> portal-postgres database `connect`
//                 (api as `connect`, DML only; migration as `connect_owner`, db-roles.sql)
//
// The relay keeps control connections and a 24 h metrics ring in memory, so it runs as exactly
// one replica with Recreate. connect-api runs one replica until its multi-replica behaviour is
// verified.

const node = "k8s-control-plane";
const traefikNamespace = "kube-system";
const vip = "10.70.50.102";
const acmeServer = "https://acme-v02.api.letsencrypt.org/directory";
const relayHost = "relay.hsulab.net";
const apiHost = "connect.hsulab.net";

const labels = { "app.kubernetes.io/part-of": "hsulab" };
const env = (name, value) => ({ name, value });
const secretEnv = (name, secret, key) => ({
  name,
  valueFrom: { secretKeyRef: { name: secret, key } },
});
const restricted = {
  runAsNonRoot: true,
  runAsUser: 65532,
  runAsGroup: 65532,
  allowPrivilegeEscalation: false,
  readOnlyRootFilesystem: true,
  capabilities: { drop: ["ALL"] },
};
// The containers run as 65532 (distroless nonroot). Secret files are root-owned, so the pod's fsGroup
// makes them group 65532 and 0440 lets that group read them (0400 failed: "permission denied").
const tlsVolume = (name, secret) => ({ name, secret: { secretName: secret, defaultMode: 0o440 } });
const tlsMount = (name, path) => ({ name, mountPath: path, readOnly: true });
const traefikSource = {
  namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": traefikNamespace } },
  podSelector: {
    matchLabels: {
      "app.kubernetes.io/name": "traefik",
      "app.kubernetes.io/instance": "traefik-kube-system",
    },
  },
};
const dns = {
  to: [
    {
      namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "kube-system" } },
      podSelector: { matchLabels: { "k8s-app": "kube-dns" } },
    },
  ],
  ports: [
    { protocol: "UDP", port: 53 },
    { protocol: "TCP", port: 53 },
  ],
};
// kube-prometheus-stack's Prometheus (namespace monitoring).
const prometheusSource = {
  namespaceSelector: { matchLabels: { "kubernetes.io/metadata.name": "monitoring" } },
  podSelector: {
    matchLabels: {
      "app.kubernetes.io/name": "prometheus",
      "operator.prometheus.io/name": "kube-stack-prometheus-kube-prometheus",
    },
  },
};
const publicHttps = {
  to: [
    {
      ipBlock: {
        cidr: "0.0.0.0/0",
        except: ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"],
      },
    },
  ],
  ports: [{ protocol: "TCP", port: 443 }],
};

export function connectResources({ ns, image, acmeEmail }) {
  if (!/^ghcr\.io\/ncku-hsulab\/hsulab-connect@sha256:[a-f0-9]{64}$/.test(image ?? ""))
    throw new Error("Immutable CONNECT_IMAGE required");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(acmeEmail ?? ""))
    throw new Error("CONNECT_ACME_EMAIL required (Let's Encrypt account contact)");

  const items = [];
  const add = (apiVersion, kind, name, body) =>
    items.push({ apiVersion, kind, metadata: { name, namespace: ns, labels }, ...body });
  const deployment = (name, podSpec, extra = {}) =>
    add("apps/v1", "Deployment", name, {
      spec: {
        replicas: 1,
        revisionHistoryLimit: 3,
        selector: { matchLabels: { app: name } },
        template: {
          metadata: { labels: { app: name, ...labels } },
          spec: {
            nodeSelector: { "kubernetes.io/hostname": node },
            imagePullSecrets: [{ name: "ghcr-pull-secret" }],
            automountServiceAccountToken: false,
            terminationGracePeriodSeconds: 30,
            securityContext: { seccompProfile: { type: "RuntimeDefault" }, fsGroup: 65532 },
            ...podSpec,
          },
        },
        ...extra,
      },
    });
  const service = (name, spec) => add("v1", "Service", name, { spec: { selector: { app: spec.app }, ...spec.body } });

  // ---- connect-api -------------------------------------------------------------------------
  deployment("connect-api", {
    containers: [
      {
        name: "api",
        image,
        imagePullPolicy: "IfNotPresent",
        command: ["/usr/local/bin/hsulab-connect", "api"],
        env: [
          env("CONNECT_LOG_LEVEL", "info"),
          env("CONNECT_LISTEN_ADDR", ":8080"),
          env("CONNECT_INTERNAL_LISTEN_ADDR", ":8081"),
          // Name info metrics (machine names, usernames) for Grafana; Prometheus only, no Service.
          env("CONNECT_METRICS_ADDR", ":9101"),
          env("CONNECT_INTERNAL_TLS_CERT", "/tls/internal/tls.crt"),
          env("CONNECT_INTERNAL_TLS_KEY", "/tls/internal/tls.key"),
          env("CONNECT_INTERNAL_CLIENT_CA", "/tls/ca/ca.crt"),
          env("CONNECT_RELAY_INTERNAL_URL", "https://connect-relay-internal:8443"),
          env("CONNECT_RELAY_CLIENT_CERT", "/tls/relay/tls.crt"),
          env("CONNECT_RELAY_CLIENT_KEY", "/tls/relay/tls.key"),
          env("CONNECT_RELAY_CA", "/tls/ca/ca.crt"),
          // One Portal origin serves the bridge (P1-P5), JWKS (P2/P7) and JWT issuer.
          env("CONNECT_PORTAL_ORIGIN", "https://portal.hsulab.net"),
          env("CONNECT_TOKEN_ISSUER", "https://portal.hsulab.net"),
          env("CONNECT_AUDIENCE", "https://connect.hsulab.net"),
          env("CONNECT_PUBLIC_API_BASE", "https://connect.hsulab.net/api/v1"),
          // Bridge calls (P1-P5) stay inside the cluster: Portal's API port 3001, reachable only
          // from connect-api by the portal-api-connect NetworkPolicy. Falls back to the public origin.
          env("HSULAB_PORTAL_BRIDGE_URL", "http://portal-api.hsulab-production.svc.cluster.local:3001"),
          // apps-wan Traefik runs in the pod network; only its X-Forwarded-For is trusted.
          env("CONNECT_TRUSTED_PROXY_CIDRS", "10.42.0.0/16"),
          // Migrations run in the receiver's bounded Job (`hsulab-connect migrate`), never on serving start.
          env("CONNECT_MIGRATE", "false"),
          // The SSH CA is created once by an explicit operator step, never by a rollout.
          env("CONNECT_SSH_CA_CREATE", "false"),
          // Portal handles connect.chain_reset since v0.1.71 (clears connectChainCreatedAt).
          env("CONNECT_CHAIN_RESET_NOTIFY", "true"),
          // Change of authority (PROTOCOL.md 12.1b): Portal accepts connect.authority_offered, connect.authority_decided
          // and connect.machine_became_lab since the release that adds them; switch on only after that release is live.
          env("CONNECT_AUTHORITY_NOTIFY", "true"),
          secretEnv("CONNECT_DATABASE_URL", "connect-runtime", "CONNECT_DATABASE_URL"),
          // Created by Portal's operator path; this release only references it.
          secretEnv("HSULAB_PORTAL_BRIDGE_TOKEN", "connect-portal-bridge", "HSULAB_PORTAL_BRIDGE_TOKEN"),
          secretEnv("CONNECT_ACTION_TOKEN_KEY", "connect-runtime", "CONNECT_ACTION_TOKEN_KEY"),
          secretEnv("CONNECT_SSH_CA_SEAL_KEY", "connect-runtime", "CONNECT_SSH_CA_SEAL_KEY"),
        ],
        ports: [
          { name: "http", containerPort: 8080 },
          { name: "internal", containerPort: 8081 },
          { name: "metrics", containerPort: 9101 },
        ],
        resources: {
          requests: { cpu: "50m", memory: "128Mi" },
          limits: { cpu: "1", memory: "512Mi" },
        },
        securityContext: restricted,
        readinessProbe: { tcpSocket: { port: 8080 }, periodSeconds: 10 },
        livenessProbe: { tcpSocket: { port: 8080 }, periodSeconds: 20, failureThreshold: 6 },
        volumeMounts: [
          tlsMount("internal-tls", "/tls/internal"),
          tlsMount("relay-client", "/tls/relay"),
          tlsMount("internal-ca", "/tls/ca"),
        ],
      },
    ],
    volumes: [
      tlsVolume("internal-tls", "connect-internal-tls"),
      tlsVolume("relay-client", "connect-relay-client"),
      tlsVolume("internal-ca", "connect-internal-ca"),
    ],
  });
  service("connect-api", {
    app: "connect-api",
    body: {
      type: "ClusterIP",
      ports: [
        { name: "http", port: 8080, targetPort: 8080, protocol: "TCP" },
        { name: "internal", port: 8081, targetPort: 8081, protocol: "TCP" },
      ],
    },
  });

  // ---- connect-relay -----------------------------------------------------------------------
  deployment(
    "connect-relay",
    {
      containers: [
        {
          name: "relay",
          image,
          imagePullPolicy: "IfNotPresent",
          command: ["/usr/local/bin/hsulab-connect", "relay"],
          env: [
            env("HSULAB_RELAY_LOG_LEVEL", "info"),
            // PROXY v1/v2 from the kube-system Traefik (cluster pod CIDR 10.42.0.0/16; node
            // podCIDRs 10.42.0.0/24 and 10.42.3.0/24 verified read-only). Other peers are refused.
            env("HSULAB_RELAY_PROXY_TRUSTED_CIDRS", "10.42.0.0/16"),
            env("HSULAB_RELAY_QUIC_ADDR", ":443"),
            env("HSULAB_RELAY_TLS_ADDR", ":443"),
            // Plain HTTP for gateway routes (X-HsuLab-Route); reached only via connect-relay-traefik.
            env("HSULAB_RELAY_TRAEFIK_ADDR", ":8080"),
            // Web terminal (PROTOCOL.md 12.8): plain WebSocket behind apps-wan Traefik, which ends TLS for
            // connect.hsulab.net. Only Portal's terminal page may open it.
            env("HSULAB_RELAY_BROWSER_ADDR", ":8090"),
            env("HSULAB_RELAY_BROWSER_ORIGINS", "https://portal.hsulab.net"),
            // WebSocket tunnel (PROTOCOL.md 8.1a): plain WebSocket behind apps-wan Traefik; the inner certificate is
            // signed by the offline tunnel CA that clients pin (Secret connect-relay-tunnel-tls, runbook).
            env("HSULAB_RELAY_TUNNEL_ADDR", ":8091"),
            env("HSULAB_RELAY_TUNNEL_CERT_FILE", "/tls/tunnel/tls.crt"),
            env("HSULAB_RELAY_TUNNEL_KEY_FILE", "/tls/tunnel/tls.key"),
            env("HSULAB_RELAY_INTERNAL_ADDR", ":8443"),
            env("HSULAB_RELAY_METRICS_ADDR", ":9100"),
            env("HSULAB_RELAY_CERT_FILE", "/tls/public/tls.crt"),
            env("HSULAB_RELAY_KEY_FILE", "/tls/public/tls.key"),
            env("HSULAB_RELAY_INTERNAL_CERT_FILE", "/tls/internal/tls.crt"),
            env("HSULAB_RELAY_INTERNAL_KEY_FILE", "/tls/internal/tls.key"),
            env("HSULAB_RELAY_INTERNAL_CLIENT_CA_FILE", "/tls/ca/ca.crt"),
            env("HSULAB_RELAY_FEED_URL", "https://connect-api:8081"),
            env("HSULAB_RELAY_FEED_CA_FILE", "/tls/ca/ca.crt"),
            env("HSULAB_RELAY_FEED_CERT_FILE", "/tls/feed/tls.crt"),
            env("HSULAB_RELAY_FEED_KEY_FILE", "/tls/feed/tls.key"),
          ],
          ports: [
            { name: "quic", containerPort: 443, protocol: "UDP" },
            { name: "tls", containerPort: 443, protocol: "TCP" },
            { name: "internal", containerPort: 8443, protocol: "TCP" },
            { name: "traefik", containerPort: 8080, protocol: "TCP" },
            { name: "browser", containerPort: 8090, protocol: "TCP" },
            { name: "tunnel", containerPort: 8091, protocol: "TCP" },
            // Metrics listener (HSULAB_RELAY_METRICS_ADDR) also serves GET /healthz for the probes below.
            { name: "metrics", containerPort: 9100, protocol: "TCP" },
          ],
          resources: {
            requests: { cpu: "100m", memory: "128Mi" },
            limits: { cpu: "2", memory: "1Gi" },
          },
          // Binding 443 as non-root needs only NET_BIND_SERVICE.
          securityContext: { ...restricted, capabilities: { drop: ["ALL"], add: ["NET_BIND_SERVICE"] } },
          // HTTP probes on the metrics listener. A tcpSocket probe on 443 reached the TLS port without a
          // PROXY header and was counted as relay_handshake_failures_total{reason="proxy_header"}.
          readinessProbe: { httpGet: { path: "/healthz", port: "metrics" }, periodSeconds: 10 },
          livenessProbe: { httpGet: { path: "/healthz", port: "metrics" }, periodSeconds: 20, failureThreshold: 6 },
          volumeMounts: [
            tlsMount("public-tls", "/tls/public"),
            tlsMount("internal-tls", "/tls/internal"),
            tlsMount("feed-client", "/tls/feed"),
            tlsMount("internal-ca", "/tls/ca"),
            tlsMount("tunnel-tls", "/tls/tunnel"),
          ],
        },
      ],
      volumes: [
        tlsVolume("public-tls", "relay-public-tls"),
        tlsVolume("tunnel-tls", "connect-relay-tunnel-tls"),
        tlsVolume("internal-tls", "relay-internal-tls"),
        tlsVolume("feed-client", "relay-feed-client"),
        tlsVolume("internal-ca", "connect-internal-ca"),
      ],
    },
    // A second replica would split in-memory control connections; replace in place instead.
    { strategy: { type: "Recreate" } },
  );
  // Traefik SNI passthrough (TCP 443 carries TLS and yamux; the relay sees the client certificate).
  service("connect-relay-tcp", {
    app: "connect-relay",
    body: { type: "ClusterIP", ports: [{ name: "tls", port: 443, targetPort: 443, protocol: "TCP" }] },
  });
  service("connect-relay-internal", {
    app: "connect-relay",
    body: {
      type: "ClusterIP",
      ports: [{ name: "internal", port: 8443, targetPort: 8443, protocol: "TCP" }],
    },
  });
  // UDP 443 only, advertised by kube-vip-public (infra-wan b9c4138: all namespaces, write limited
  // to this Service). Local keeps source addresses,
  // which the relay needs for its per-source-IP connection limit.
  service("connect-relay-udp", {
    app: "connect-relay",
    body: {
      type: "LoadBalancer",
      loadBalancerClass: "kube-vip.io/kube-vip-class",
      ports: [{ name: "quic", port: 443, targetPort: 443, protocol: "UDP" }],
      externalTrafficPolicy: "Local",
      allocateLoadBalancerNodePorts: false,
      // Static VIP in externalIPs keeps kube-proxy routing even before the status is set.
      externalIPs: [vip],
    },
  });
  items.at(-1).metadata.annotations = { "kube-vip.io/loadbalancerIPs": vip };
  // Gateway routes: ClusterIP only, reached by the kube-system Traefik (see NetworkPolicy).
  service("connect-relay-traefik", {
    app: "connect-relay",
    body: {
      type: "ClusterIP",
      ports: [{ name: "traefik", port: 8080, targetPort: 8080, protocol: "TCP" }],
    },
  });

  // Web terminal WebSocket: ClusterIP, reached only by apps-wan Traefik (see NetworkPolicy).
  service("connect-relay-browser", {
    app: "connect-relay",
    body: {
      type: "ClusterIP",
      ports: [{ name: "browser", port: 8090, targetPort: 8090, protocol: "TCP" }],
    },
  });

  // WebSocket tunnel: ClusterIP, reached only by apps-wan Traefik (see NetworkPolicy).
  service("connect-relay-tunnel", {
    app: "connect-relay",
    body: {
      type: "ClusterIP",
      ports: [{ name: "tunnel", port: 8091, targetPort: 8091, protocol: "TCP" }],
    },
  });

  // ---- Traefik (apps-wan) ------------------------------------------------------------------
  add("traefik.io/v1alpha1", "Middleware", "connect-security", {
    spec: {
      headers: {
        customRequestHeaders: { "X-Forwarded-Proto": "https" },
        contentTypeNosniff: true,
        frameDeny: true,
        referrerPolicy: "no-referrer",
        permissionsPolicy: "camera=(), microphone=(), geolocation=()",
        stsSeconds: 86400,
        forceSTSHeader: true,
        contentSecurityPolicy: "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        customResponseHeaders: { "X-Robots-Tag": "noindex, nofollow, noarchive" },
      },
    },
  });
  add("traefik.io/v1alpha1", "IngressRoute", "connect-api", {
    spec: {
      entryPoints: ["apps-wan"],
      routes: [
        {
          kind: "Rule",
          match: `Host(\`${apiHost}\`)`,
          services: [{ name: "connect-api", port: 8080 }],
          middlewares: [{ name: "connect-security" }],
        },
        {
          // The longer rule wins over the Host rule above (Traefik orders routes by rule length).
          kind: "Rule",
          match: `Host(\`${apiHost}\`) && Path(\`/v1/browser\`)`,
          services: [{ name: "connect-relay-browser", port: 8090 }],
          middlewares: [{ name: "connect-security" }],
        },
        {
          // The tunnel's outer leg ends here; the relay's own TLS runs inside the WebSocket.
          kind: "Rule",
          match: `Host(\`${apiHost}\`) && Path(\`/v1/tunnel\`)`,
          services: [{ name: "connect-relay-tunnel", port: 8091 }],
          middlewares: [{ name: "connect-security" }],
        },
      ],
      tls: { certResolver: "letsencrypt" },
    },
  });
  add("traefik.io/v1alpha1", "IngressRouteTCP", "connect-relay-tls", {
    spec: {
      entryPoints: ["apps-wan"],
      routes: [
        {
          match: `HostSNI(\`${relayHost}\`)`,
          // The relay trusts PROXY v2 only from the Traefik pod network and needs the client
          // address for its per-source-IP limit. Do not apply this route before the relay build
          // that parses PROXY headers is deployed (runbook).
          services: [{ name: "connect-relay-tcp", port: 443, proxyProtocol: { version: 2 } }],
        },
      ],
      tls: { passthrough: true },
    },
  });

  // ---- cert-manager ------------------------------------------------------------------------
  const issuer = (name, spec) => add("cert-manager.io/v1", "Issuer", name, { spec });
  const certificate = (name, spec) => add("cert-manager.io/v1", "Certificate", name, { spec });
  issuer("connect-letsencrypt-dns01", {
    acme: {
      email: acmeEmail,
      server: acmeServer,
      privateKeySecretRef: { name: "connect-letsencrypt-account" },
      solvers: [
        {
          dns01: {
            cloudflare: { apiTokenSecretRef: { name: "connect-cloudflare-dns", key: "api-token" } },
          },
        },
      ],
    },
  });
  issuer("connect-selfsigned", { selfSigned: {} });
  certificate("connect-internal-ca", {
    isCA: true,
    commonName: "HsuLab Connect internal CA",
    secretName: "connect-internal-ca",
    duration: "43800h",
    renewBefore: "720h",
    privateKey: { algorithm: "ECDSA", size: 256 },
    issuerRef: { name: "connect-selfsigned", kind: "Issuer" },
  });
  issuer("connect-internal-ca-issuer", { ca: { secretName: "connect-internal-ca" } });
  const internalCert = (name, secretName, dnsNames, usage) =>
    certificate(name, {
      secretName,
      ...(dnsNames.length ? { dnsNames } : {}),
      commonName: dnsNames[0] ?? name,
      duration: "2160h",
      renewBefore: "720h",
      privateKey: { algorithm: "ECDSA", size: 256, rotationPolicy: "Always" },
      usages: usage,
      issuerRef: { name: "connect-internal-ca-issuer", kind: "Issuer" },
    });
  const svcNames = (svc) => [svc, `${svc}.${ns}`, `${svc}.${ns}.svc.cluster.local`];
  internalCert("connect-internal-tls", "connect-internal-tls", svcNames("connect-api"), [
    "server auth",
    "digital signature",
    "key encipherment",
  ]);
  internalCert("relay-internal-tls", "relay-internal-tls", svcNames("connect-relay-internal"), [
    "server auth",
    "digital signature",
    "key encipherment",
  ]);
  internalCert("connect-relay-client", "connect-relay-client", [], [
    "client auth",
    "digital signature",
    "key encipherment",
  ]);
  internalCert("relay-feed-client", "relay-feed-client", [], [
    "client auth",
    "digital signature",
    "key encipherment",
  ]);
  certificate("connect-relay-public", {
    secretName: "relay-public-tls",
    commonName: relayHost,
    dnsNames: [relayHost],
    duration: "2160h",
    renewBefore: "720h",
    privateKey: { algorithm: "ECDSA", size: 256, rotationPolicy: "Always" },
    issuerRef: { name: "connect-letsencrypt-dns01", kind: "Issuer" },
  });

  // ---- NetworkPolicies (additive to default-deny in this namespace) ------------------------
  const policy = (name, podLabel, policyTypes, rules) =>
    add("networking.k8s.io/v1", "NetworkPolicy", name, {
      spec: { podSelector: { matchLabels: podLabel }, policyTypes, ...rules },
    });
  policy("connect-api-ingress", { app: "connect-api" }, ["Ingress"], {
    ingress: [
      { from: [traefikSource], ports: [{ protocol: "TCP", port: 8080 }] },
      { from: [{ podSelector: { matchLabels: { app: "connect-relay" } } }], ports: [{ protocol: "TCP", port: 8081 }] },
      // Prometheus scrapes the info metrics listener (CONNECT_METRICS_ADDR).
      { from: [prometheusSource], ports: [{ protocol: "TCP", port: 9101 }] },
    ],
  });
  policy("connect-api-egress", { app: "connect-api" }, ["Egress"], {
    egress: [
      dns,
      { to: [{ podSelector: { matchLabels: { app: "connect-relay" } } }], ports: [{ protocol: "TCP", port: 8443 }] },
      { to: [{ podSelector: { matchLabels: { app: "portal-postgres" } } }], ports: [{ protocol: "TCP", port: 5432 }] },
      // Bridge calls to Portal's API port only (see portal-api-connect).
      { to: [{ podSelector: { matchLabels: { app: "portal" } } }], ports: [{ protocol: "TCP", port: 3001 }] },
      publicHttps,
    ],
  });
  policy("connect-relay-ingress", { app: "connect-relay" }, ["Ingress"], {
    ingress: [
      {
        from: [{ ipBlock: { cidr: "0.0.0.0/0" } }, { ipBlock: { cidr: "::/0" } }],
        ports: [{ protocol: "UDP", port: 443 }],
      },
      {
        from: [traefikSource],
        ports: [
          { protocol: "TCP", port: 443 },
          { protocol: "TCP", port: 8080 },
          { protocol: "TCP", port: 8090 },
          { protocol: "TCP", port: 8091 },
        ],
      },
      { from: [{ podSelector: { matchLabels: { app: "connect-api" } } }], ports: [{ protocol: "TCP", port: 8443 }] },
      // Prometheus scrapes the relay's metrics listener (HSULAB_RELAY_METRICS_ADDR).
      { from: [prometheusSource], ports: [{ protocol: "TCP", port: 9100 }] },
    ],
  });
  // Portal's API accepts bridge calls from connect-api only (additive to portal-app).
  add("networking.k8s.io/v1", "NetworkPolicy", "portal-api-connect", {
    spec: {
      podSelector: { matchLabels: { app: "portal" } },
      policyTypes: ["Ingress"],
      ingress: [
        {
          from: [{ podSelector: { matchLabels: { app: "connect-api" } } }],
          ports: [{ protocol: "TCP", port: 3001 }],
        },
      ],
    },
  });
  policy("connect-relay-egress", { app: "connect-relay" }, ["Egress"], {
    egress: [
      dns,
      { to: [{ podSelector: { matchLabels: { app: "connect-api" } } }], ports: [{ protocol: "TCP", port: 8081 }] },
    ],
  });
  policy("connect-migration-egress", { app: "connect-migration" }, ["Egress"], {
    egress: [
      dns,
      { to: [{ podSelector: { matchLabels: { app: "portal-postgres" } } }], ports: [{ protocol: "TCP", port: 5432 }] },
    ],
  });
  add("networking.k8s.io/v1", "NetworkPolicy", "portal-postgres-connect", {
    spec: {
      podSelector: { matchLabels: { app: "portal-postgres" } },
      policyTypes: ["Ingress"],
      ingress: [
        {
          from: [
            { podSelector: { matchLabels: { app: "connect-api" } } },
            { podSelector: { matchLabels: { app: "connect-migration" } } },
          ],
          ports: [{ protocol: "TCP", port: 5432 }],
        },
      ],
    },
  });

  // No PriorityClass: Connect pods use the default priority, as Portal and web do.
  return { items };
}
