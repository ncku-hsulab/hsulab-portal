# Prepared independent agent for shared Traefik

Prepared source only; no production apply, push, DNS, Tunnel or Cloudflare proxy
change. The confirmed direct/VPN application host is `app.apps.hsulab.net` under
`APP_ROUTE_SUFFIX=apps.hsulab.net` (WAN routes) and `APP_ROUTE_INTERNAL_SUFFIX=int.hsulab.net`
(INTERNAL routes); preserve ACME coverage for both wildcards. DNS: `*.apps.hsulab.net` → the public
address, `*.int.hsulab.net` → the LAN/VPN ingress `10.70.50.100`, both DNS-only. The signed config
carries `internalSuffix` only when it differs, so upgrade the agent before setting it.
Existing NAS public traffic uses the existing Tunnel per main's latest inspection.
Preserve the fixed NAS CRD routes and all existing ingress paths as well.

## Resources and fault isolation

The existing kube-system Traefik remains the only public ingress controller.
**The agent is a separate Deployment, not a sidecar.** Omitting a sidecar readiness
probe does not isolate PodReady from a crashing/non-running container. With this
layout an agent crash, image pull failure or missing agent Secret affects its own
pod and application authentication, not Traefik's pod or NAS Service endpoints.

The renderer preserves existing chart values, providers, ACME storage, entrypoints,
Traefik containers/probes and placement. Its only Traefik additions are a watched
file-provider directory and read-only mount of a **new dynamic PVC**. It adds:

- `kube-system/portal-gateway-agent` Deployment, one replica, Recreate, no service
  account token. Infra GitOps alone owns its approved immutable Portal image.
- `portal-gateway-dynamic` RWO PVC, mounted read/write by the agent and read-only
  by Traefik. It contains only generated dynamic routing, never credentials/state.
- `portal-gateway-state` RWO PVC, mounted only by the agent. Signed private state
  remains 0600; generated dynamic files are 0640 with UID 1000 / GID 65532.
- A private `portal-gateway-agent` ClusterIP Service on 8081 (maintenance) and
  8082 (auth/callback). NetworkPolicy allows only the exact shared-Traefik pod
  labels in kube-system to reach these ports.
- Private `hsulab-production/portal-api` Service on 3001 and additive ingress
  policy allowing only the exact independent-agent labels in kube-system.
  The API allowance no longer selects shared-Traefik pods.

### Application NetworkPolicies

叢集內服務請允許 Traefik 與 portal-gateway-agent 連入。

Routed traffic arrives from the kube-system Traefik pods, but 測試連線 (`hsulab expose`,
saving a route) connects from the `portal-gateway-agent` pod. A namespace that denies by
default and admits only Traefik makes kube-router reject the probe, so Portal shows it as
refused while the route itself may work. Add the agent as a second source, on the upstream
port only:

```yaml
ingress:
  - from:
      - namespaceSelector:
          matchLabels: { kubernetes.io/metadata.name: kube-system }
        podSelector:
          matchLabels:
            app.kubernetes.io/name: traefik
            app.kubernetes.io/instance: traefik-kube-system
      - namespaceSelector:
          matchLabels: { kubernetes.io/metadata.name: kube-system }
        podSelector:
          matchLabels: { app.kubernetes.io/name: portal-gateway-agent }
    ports:
      - { protocol: TCP, port: 8080 }
```

`examples/whoami.yaml` follows this. When every gateway reports a cluster address as refused,
the probe result's `hint` says so.

The agent has required PodAffinity to Traefik's existing complete pod selector,
with topology key `kubernetes.io/hostname`. It follows Traefik; no new selector or
placement rule is imposed on Traefik. RWO multi-pod access requires both pods on
the same node and CSI support; verify this before the shared mount is enabled.
Affinity is scheduling-time only: for a cross-node Traefik move, main must stop
or evict the agent first and coordinate CSI detach/attach. An old agent holding
RWO storage can otherwise delay the move. Provision and verify both PVCs first.
Shared-storage failure can still affect Traefik; this is agent-process isolation,
not an assertion that storage or the ingress is highly available.

The agent's process liveness accepts both 200 and 503 from its auth health endpoint
so missing/stale authorization state does not cause restart loops. It has no
readiness dependency on Portal. Common Traefik probes do not call the agent.
Public app checks still need the running agent for credential stripping; an agent
crash can interrupt app routes, while fixed NAS routes do not call it.

## Remote endpoints and self-loop protection

The independent agent binds on 0.0.0.0. `GATEWAY_AUTH_URL` and
`GATEWAY_MAINTENANCE_URL` point the existing renderer to the private agent Service.
Legacy standalone defaults remain loopback. `GATEWAY_TLS_PROBE` points to
`traefik-public.kube-system.svc.cluster.local:443`, with SNI for `*.apps.hsulab.net`.
There are no new hostPorts, public Services, Traefik instances or ACME writers.

Any-mode permits ordinary Pod/Service IPs. Both modes hard-deny Kubernetes API
`10.43.0.1`, control node `10.70.50.1`, ingress VIPs `10.70.50.100`–`.102` (fixed in code, not configurable), loopback, multicast,
metadata (including `fd20:ce::254`), mapped/translation ranges and operator blocks.
Restricted mode retains whole-cluster-range denial. The agent adds its own current
interface IPv4/IPv6 addresses as exact host blocks.

An independent agent cannot discover Traefik Pod IPs from its own interfaces or
a normal Service's DNS. The minimal proposed additional source is a **headless
Service** selecting the same exact Traefik labels with `publishNotReadyAddresses`.
`ingress-discovery-service.yaml` is a separate **review/approval artifact**, not
silently included in another resource. Main must approve this source before
activation or provide an equivalently reliable source; do not remove the guard
or substitute a static Pod-IP snapshot that becomes stale on a rollout.

`GATEWAY_INGRESS_POD_HOST` enables the prepared DNS guard. It resolves both address
families for that source, the existing Traefik Service and the agent Service.
Those pod/service aliases join the exact self-block list on config verification
and request-time memory checks. Resolution runs at startup and each config tick,
independently of Portal availability. Missing proof or partial DNS failure refuses
new config and returns 503 from app checks/auth health, with a discovery error in
reports. It cannot affect fixed NAS CRD routing. No Kubernetes credentials or
request-path DNS calls are introduced. CoreDNS/EndpointSlice propagation and the
poll interval still need real rollover acceptance; this is not zero-delay discovery.
Main must retain known WAN/NAT aliases in the deployment blocked list; these are
not guaranteed to appear in Service DNS or interface addresses.

## Render for review

Set `INFRA_ROOT` to the infra checkout and `PORTAL_AGENT_IMAGE` to an approved
**new** immutable image containing this independent-agent policy/cache/discovery
code. Existing live-image renders are comparison baselines only.

```sh
bun --no-env-file deploy/k8s/shared-traefik.mjs \
  "$INFRA_ROOT" "$PORTAL_AGENT_IMAGE" deploy/k8s/generated/shared-traefik
```

Inputs are only infra's `clusters/lab/infrastructure/public-ingress/traefik-config.yaml`
and `service.yaml`. Output cannot be inside the infra tree:

- `traefik-config.yaml`: replacement for the one existing HelmChartConfig.
- `gateway-resources.yaml`: independent Deployment, two PVCs, two ClusterIP
  Services and two NetworkPolicies.
- `ingress-discovery-service.yaml`: separately reviewed headless DNS source.

After approval, main places these into infra's existing public-ingress
Kustomization. Do not create a duplicate HelmChartConfig, apply the initial
standalone gateway manifest, or make the Portal release receiver patch agent
images. Initial PVC mounting requires a reviewed common-ingress rollout window;
later agent-only image updates must not roll shared Traefik.

**Bump the agent with every Portal release that changes gateway code.** The receiver
updates Portal only. A new agent still reads what the previous Portal sends, but an old
agent may not read what a newer one sends: it reports `stale access`, `HsuLabGatewayAgentUnhealthy`
fires and every 單一登入 path answers 503 (v0.1.84, 2026-12-04, about 40 minutes).
`release.sh` prints this step when `app-routes/` or `gateway-guests/` changed: once the
release is deployed, set `gateway-resources.yaml` in infra to the deployed Portal API
digest, push, and reconcile Flux. Since v0.1.85 the receiver also holds a release, before
backup or migration, while an online agent runs a release older than it needs
(`apps/api/gateway-agent-minimum.json`); see "Gateway agent preflight" in README.md.

## Publication, credentials and release gates

Saving is not publishing. Admins explicitly publish a signed config, then the
agent automatically validates/writes it and Traefik watches the shared directory.
The published `allowAnyUpstream` flag is signed and defaults false for old payloads;
registered approved CIDRs may be public or private IPv4/IPv6 in either mode.
With the flag false, targets must still match that explicit approval list. CIDRs
must be canonical network addresses; wholly hard-denied ranges are rejected.
Broad approvals never override individual hard-denied, control or self targets,
and registering a CIDR never creates or publishes a route automatically.
Portal enables the approved mode with `GATEWAY_ALLOW_ANY_UPSTREAM=true`. The overview
fields `allowAnyUpstream` and `upstreamPolicyChanged` support policy-only publishing.

Authorization state has an approved **300-second** maximum offline age, based on
signed `issuedAt` including across restart. Session/token expiry applies sooner.
204/304 replies trigger a complete signed refresh, never extend age themselves;
malformed/future/older-generation state cannot refresh it. Public rules survive
stale auth state; protected checks/auth health return 503 and reports mark stale.
Discovery failure is a separate fail-closed condition for app checks.

Secret names/key names only:

| Namespace / Secret                             | Required keys                                       |
| ---------------------------------------------- | --------------------------------------------------- |
| `hsulab-production/portal-runtime`             | `GATEWAY_CONFIG_SIGNING_KEY`, `GATEWAY_AGENT_TOKEN` |
| `kube-system/apps-gateway`                     | `GATEWAY_CONFIG_PUBLIC_KEY`, `GATEWAY_AGENT_TOKEN`  |
| `kube-system/ghcr-pull-secret`                 | Existing read-only registry credential              |
| Existing `kube-system/traefik-acme-cloudflare` | Existing `api-token`, `email`, unchanged            |

Legacy `GATEWAY_TOKEN_KEY` does not activate this protocol. Main reports no suffix,
new keys/token, registered networks, routes or published versions. No actual
upstream/sample route is created here. Acceptance still requires a new compatible
release image, new credentials, configured suffix, an approved destination/route,
explicit signed config publication and signed SSO bootstrap. Preserve existing
accounts/data, issuer/client settings, Tunnel, VIP, NAS CA/allowlist and ACME PVC.
Back up both new PVCs and relevant kube-system recovery configuration first.

## Verification and main handoff

```sh
node --test apps/api/test/gateway-config.test.ts apps/api/test/gateway-agent.test.ts \
  apps/api/test/app-route-policy.test.ts apps/api/test/gateway-access.test.ts \
  apps/api/test/gateway-file-permissions.test.ts apps/api/test/gateway-refresh.test.ts
bun --no-env-file test ./apps/dashboard/test/app-routes-policy.test.tsx \
  ./deploy/k8s/shared-traefik.test.mjs
```

Set `SHARED_TRAEFIK_INFRA="$INFRA_ROOT"`, `SHARED_TRAEFIK_CHART` to the local
packaged chart archive and `SHARED_TRAEFIK_HELM` to the installed Helm executable
for the optional offline chart test. It parses/render-compares the actual packaged
chart and asserts unchanged Traefik containers, health, placement and existing
volumes after removing only intended file-provider additions. It uses no cluster
API or runtime Secret values.

Main's real API/agent/Traefik runtime gate uses the existing isolated DB/Docker
harness (database must be the isolated local test container on loopback, started by `bun run ci`):

```sh
GATEWAY_E2E_TRAEFIK_IMAGE=traefik:v3.6.10 \
  DATABASE_URL="$GATEWAY_TEST_DATABASE_URL" node apps/api/test/apps-gateway.e2e.ts
```

Use the existing fixture environment and migrate the isolated test schema first,
as CI does. Only `traefik:v3.6.10` and `traefik:v3.7.13` are accepted; default remains
3.7.13 for existing manual callers, and CI explicitly runs shared version 3.6.10.
No production Traefik upgrade is implied. This harness proves protocol rendering;
main reported the shared-version 3.6.10 E2E passed, with its test log at
`/tmp/hsulab-account-gateway-e2e.log` (not independently rerun in this task).
Kubernetes acceptance additionally must prove cross-pod RWO watcher delivery,
affinity/CSI behavior, NetworkPolicies, ingress DNS rollover/self-blocks and that
agent CrashLoop/scale-to-zero leaves Traefik/NAS endpoints and responses healthy.
Then verify direct/VPN TLS, SSO/cookie round trip, roles/revocation, stale-state
behavior and existing NAS/Tunnel paths. An appliedVersion is not end-to-end proof.
