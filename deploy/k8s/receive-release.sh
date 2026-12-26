#!/usr/bin/env bash
set -euo pipefail
umask 077
repo=${1:-}
[[ $repo == hsulab-web || $repo == hsulab-portal || $repo == hsulab-connect ]] || exit 2
IFS= read -r -n 100 version
if [[ $version == check ]]; then echo "K8s deployment receiver ready: $repo"; exit 0; fi
IFS= read -r -n 200 image
IFS= read -r -n 200 dashboard
IFS= read -r -n 100 actor
IFS= read -r -n 8192 token
if IFS= read -r -n 1 extra || [[ -n $extra ]]; then exit 2; fi
[[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $image =~ ^ghcr.io/ncku-hsulab/$repo@sha256:[a-f0-9]{64}$ ]] || exit 2
[[ $actor =~ ^[a-zA-Z0-9-]{1,39}$ && $token =~ ^[a-zA-Z0-9_.-]+$ ]] || exit 2
# Release Jobs run as the image's non-root user (node and bun are 1000, distroless nonroot 65532).
if [[ $repo == hsulab-portal ]]; then
 [[ $dashboard =~ ^ghcr.io/ncku-hsulab/hsulab-portal-dashboard@sha256:[a-f0-9]{64}$ ]] || exit 2
 project=portal; migrate=db:deploy; secret=portal-runtime; uid=1000
elif [[ $repo == hsulab-connect ]]; then
 # Connect has one image for both roles and no dashboard. Its migrations are Go/goose.
 [[ -z $dashboard ]] || exit 2
 project=connect; migrate=hsulab-connect:migrate; secret=connect-runtime; uid=65532
else
 [[ -z $dashboard ]] || exit 2
 project=web; migrate=db:migrate; secret=web-runtime; uid=1000
fi
# Migrations run as the schema owner; the serving pods' role (in $secret) has DML only (db-roles.sql).
owner_secret=$project-db-owner
# The namespace already has a durable, approved read-only registry credential.
# Never persist the short-lived GitHub Actions installation token.
unset token
root=/opt/hsulab
exec 9>"$root/deploy.lock"
flock -w 900 9
k=(kubectl -n hsulab-production)
# Provenance before anything runs: every image must carry a Sigstore keyless signature from this
# repository's release workflow at this exact version tag (GitHub Actions OIDC). Whoever can push
# to GHCR, or publish release metadata, cannot get another image deployed.
identity="^https://github\\.com/ncku-hsulab/$repo/\\.github/workflows/release\\.yml@refs/tags/${version//./\\.}\$"
creds=$(mktemp -d "$root/state/.cosign.XXXXXX")
trap 'rm -rf "$creds"' EXIT
# The registry login is the namespace's read-only pull credential; it stays in a 0700 directory
# for the duration of the check.
"${k[@]}" get secret ghcr-pull-secret -o 'jsonpath={.data.\.dockerconfigjson}' | base64 -d > "$creds/config.json"
verified=true
for ref in "$image" ${dashboard:+"$dashboard"}; do
 # A registry or Sigstore hiccup gets two more tries; a wrong or missing signature fails each one.
 for attempt in 1 2 3; do
  if DOCKER_CONFIG=$creds TUF_ROOT=$root/sigstore "$root/bin/cosign" verify \
    --certificate-oidc-issuer https://token.actions.githubusercontent.com \
    --certificate-identity-regexp "$identity" \
    --certificate-github-workflow-repository "ncku-hsulab/$repo" \
    "$ref" > /dev/null; then
   continue 2
  fi
  (( attempt == 3 )) || sleep "${COSIGN_RETRY_SECONDS:-10}"
 done
 verified=false
done
rm -rf "$creds"
trap - EXIT
$verified || { echo "Signature check failed: $repo $version is not signed by its release workflow; the running release was not changed." >&2; exit 1; }
# Pull all release images before maintenance. Registry delays must not consume the
# migration deadline or take a healthy application offline.
warm_digest=$(printf '%s\n%s\n' "$image" "$dashboard" | sha256sum | cut -c1-32)
warm="warm-$project-$warm_digest"
jq -n --arg warm "$warm" --arg project "$project" --arg image "$image" --arg dashboard "$dashboard" --argjson uid "$uid" '{apiVersion:"batch/v1",kind:"Job",metadata:{name:$warm,namespace:"hsulab-production"},spec:{backoffLimit:0,activeDeadlineSeconds:1800,ttlSecondsAfterFinished:3600,template:{metadata:{labels:{app:($project+"-image-warm")}},spec:{nodeSelector:{"kubernetes.io/hostname":"k8s-control-plane"},restartPolicy:"Never",automountServiceAccountToken:false,securityContext:{runAsNonRoot:true,runAsUser:$uid,runAsGroup:$uid,seccompProfile:{type:"RuntimeDefault"}},imagePullSecrets:[{name:"ghcr-pull-secret"}],containers:([$image,$dashboard]|map(select(length>0))|to_entries|map({name:("image-"+(.key|tostring)),image:.value,imagePullPolicy:"IfNotPresent",command:(if $project == "connect" then ["/usr/local/bin/hsulab-connect","help"] else ["/bin/sh","-c","exit 0"] end),resources:{requests:{cpu:"10m",memory:"16Mi"},limits:{cpu:"100m",memory:"64Mi"}},securityContext:{allowPrivilegeEscalation:false,readOnlyRootFilesystem:true,capabilities:{drop:["ALL"]}}}))}}}}' > "$root/state/$warm.json"
"${k[@]}" delete job "$warm" --ignore-not-found --wait=true
"${k[@]}" create -f "$root/state/$warm.json"
"${k[@]}" wait --for=condition=complete "job/$warm" --timeout=1830s || { echo 'Image preparation failed; the running release was not changed.' >&2; exit 1; }
# HsuLab Connect has its own stopped-writer sequence (two Deployments, Go migrations, no tunnel route).
if [[ $project == connect ]]; then exec "$root/bin/connect-release.sh" "$version" "$image" "$actor"; fi
# Two replicas serve each application; releases roll them one at a time.
replicas=2
# Read-only: are the new image's pending migrations expand-only? Then the previous
# release keeps serving through backup, migration and a rolling update.
plan_job="plan-$project-${image##*:}"
plan_job=${plan_job:0:50}
jq -n --rawfile script "$root/bin/migration-plan.mjs" --arg job "$plan_job" --arg project "$project" --arg image "$image" --arg secret "$secret" --arg version "$version" --argjson uid "$uid" '{apiVersion:"batch/v1",kind:"Job",metadata:{name:$job,namespace:"hsulab-production"},spec:{backoffLimit:0,activeDeadlineSeconds:120,ttlSecondsAfterFinished:3600,template:{metadata:{labels:{app:($project+"-migration")}},spec:{nodeSelector:{"kubernetes.io/hostname":"k8s-control-plane"},restartPolicy:"Never",automountServiceAccountToken:false,securityContext:{runAsNonRoot:true,runAsUser:$uid,runAsGroup:$uid,seccompProfile:{type:"RuntimeDefault"}},imagePullSecrets:[{name:"ghcr-pull-secret"}],containers:[{name:"plan",image:$image,imagePullPolicy:"IfNotPresent",command:["bun","-e",$script],env:[{name:"HSULAB_PLAN",value:"run"},{name:"HSULAB_RELEASE",value:$version},{name:"DATABASE_URL",valueFrom:{secretKeyRef:{name:$secret,key:"DATABASE_URL"}}}],resources:{requests:{cpu:"50m",memory:"64Mi"},limits:{cpu:"500m",memory:"256Mi"}},securityContext:{allowPrivilegeEscalation:false,capabilities:{drop:["ALL"]}}}]}}}}' > "$root/state/$plan_job.json"
"${k[@]}" delete job "$plan_job" --ignore-not-found --wait=true
"${k[@]}" create -f "$root/state/$plan_job.json"
plan="PLAN downtime plan unavailable"
gateway="GATEWAY hold preflight unavailable"
if "${k[@]}" wait --for=condition=complete "job/$plan_job" --timeout=150s; then
 plan_log=$("${k[@]}" logs "job/$plan_job")
 plan=$(grep -m1 '^PLAN ' <<< "$plan_log" || echo "PLAN downtime plan unreadable")
 # Images before the gateway preflight print no GATEWAY line.
 gateway=$(grep -m1 '^GATEWAY ' <<< "$plan_log" || echo "GATEWAY ok")
fi
printf '%s\n' "$plan" "$gateway" > "$root/state/$plan_job.log"
echo "Migration plan: $plan"
# An online gateway agent older than this release needs would refuse every
# signed-in request once Portal sends it. Hold before backup or migration: nothing has changed,
# so poll-release.sh retries the same release once the agent image is updated. Portal tells
# administrators (system.gateway_release_held) when the preflight could record the hold.
if [[ $project == portal && $gateway != "GATEWAY ok" ]]; then
 echo "Gateway preflight: ${gateway#GATEWAY }" >&2
 echo 'Release held: update the gateway agent image first; the running release was not changed.' >&2
 exit 75
fi
online=false
[[ $plan == "PLAN online" ]] && online=true
if $online; then
 # Writers keep running: the database dump is still a consistent snapshot.
 if ! "$root/bin/run-backup-job.sh" daily; then
  echo 'Backup was not acknowledged; the running release was not changed.' >&2
  exit 1
 fi
else
"$root/bin/tunnel-route.sh" "$project" maintenance
"${k[@]}" scale deployment "$project" --replicas=0
if [[ $project == web ]]; then "${k[@]}" scale deployment web-worker --replicas=0; fi
if [[ -n $("${k[@]}" get pods -l "app=$project" -o name) ]]; then
 "${k[@]}" wait --for=delete pod -l "app=$project" --timeout=90s
fi
if [[ $project == web && -n $("${k[@]}" get pods -l app=web-worker -o name) ]]; then
 "${k[@]}" wait --for=delete pod -l app=web-worker --timeout=90s
fi
# Not expand-only: freeze this project's writers before its recovery point and migration.
if ! "$root/bin/run-backup-job.sh" daily; then
 # No migration or image change has begun: safely resume the unchanged release.
 "${k[@]}" scale deployment "$project" --replicas="$replicas"
 if [[ $project == web ]]; then "${k[@]}" scale deployment web-worker --replicas=1; fi
 "${k[@]}" rollout status "deployment/$project" --timeout=180s
 "$root/bin/tunnel-route.sh" "$project" k8s
 echo 'Backup was not acknowledged; previous release resumed without migration.' >&2
 exit 1
fi
fi
job="migrate-$project-${image##*:}"
job=${job:0:50}
# A newly created pod can see a refused service connection until CNI rules settle.
# Wait only for TCP readiness; execute schema migration exactly once.
migration_bootstrap='import net from "node:net"; const u=new URL(process.env.DATABASE_URL); let ready=false; const until=Date.now()+30000; while(Date.now()<until){try{await new Promise((resolve,reject)=>{const s=net.connect({host:u.hostname,port:Number(u.port)||5432},()=>{s.end();resolve()});s.on("error",reject);s.setTimeout(2000,()=>s.destroy(new Error("not-ready")))});ready=true;break}catch{await Bun.sleep(500)}} if(!ready)throw new Error("Database readiness deadline exceeded"); const p=Bun.spawn(["bun","run",Bun.argv.at(-1)],{stdout:"inherit",stderr:"inherit"}); process.exit(await p.exited);'
jq -n --arg bootstrap "$migration_bootstrap" --arg job "$job" --arg project "$project" --arg image "$image" --arg migrate "$migrate" --arg secret "$owner_secret" --argjson uid "$uid" '{apiVersion:"batch/v1",kind:"Job",metadata:{name:$job,namespace:"hsulab-production"},spec:{backoffLimit:0,activeDeadlineSeconds:300,ttlSecondsAfterFinished:3600,template:{metadata:{labels:{app:($project+"-migration")}},spec:{nodeSelector:{"kubernetes.io/hostname":"k8s-control-plane"},restartPolicy:"Never",automountServiceAccountToken:false,securityContext:{runAsNonRoot:true,runAsUser:$uid,runAsGroup:$uid,seccompProfile:{type:"RuntimeDefault"}},imagePullSecrets:[{name:"ghcr-pull-secret"}],containers:[{name:"migration",image:$image,imagePullPolicy:"IfNotPresent",command:["bun","-e",$bootstrap,$migrate],env:[{name:"DATABASE_URL",valueFrom:{secretKeyRef:{name:$secret,key:"DATABASE_URL"}}}],resources:{requests:{cpu:"100m",memory:"128Mi"},limits:{cpu:"2",memory:"1Gi"}},securityContext:{allowPrivilegeEscalation:false,capabilities:{drop:["ALL"]}}}]}}}}' > "$root/state/$job.json"
if "${k[@]}" get job "$job" >/dev/null 2>&1; then
 [[ $("${k[@]}" get job "$job" -o jsonpath='{.status.succeeded}') == 1 ]] || { echo 'Existing migration failed; review before retrying.' >&2; exit 1; }
else
 "${k[@]}" create -f "$root/state/$job.json"
fi
if ! "${k[@]}" wait --for=condition=complete "job/$job" --timeout=330s; then
 if $online; then echo "Migration failed; the previous release is still serving. Backups are on NAS." >&2
 else echo "Migration failed; maintenance stays enabled. Backups are on NAS." >&2; fi
 exit 1
fi
"${k[@]}" logs "job/$job" > "$root/state/$job.log"
if [[ $project == web ]]; then
 "${k[@]}" set image deployment/web app="$image"
 "${k[@]}" set image deployment/web-worker worker="$image"
 "${k[@]}" scale deployment web --replicas="$replicas"
 "${k[@]}" scale deployment web-worker --replicas=1
 "${k[@]}" rollout status deployment/web-worker --timeout=180s
else
 # Inventory first ships in v0.1.9. Older compatible image rollbacks remove the
 # sidecar, rather than starting a worker entry point absent from those images.
 IFS=. read -r major minor patch <<< "${version#v}"
 inventory_enabled=false
 if (( 10#$major > 0 || 10#$minor > 1 || (10#$minor == 1 && 10#$patch >= 9) )); then inventory_enabled=true; fi
 # Apply only release containers after the stopped-writer backup and migration.
 jq -n --arg image "$image" --arg dashboard "$dashboard" --argjson enabled "$inventory_enabled" '{spec:{template:{spec:{containers:[{name:"api",image:$image},{name:"dashboard",image:$dashboard},(if $enabled then {name:"inventory",image:$image,imagePullPolicy:"IfNotPresent",command:["node","apps/api/src/features/inventory/worker.ts"],env:([{name:"DATABASE_URL",valueFrom:{secretKeyRef:{name:"portal-runtime",key:"DATABASE_URL"}}}]+(["SYNC_GITHUB_ORG","SYNC_GITHUB_APP_ID","SYNC_GITHUB_INSTALLATION_ID","SYNC_GITHUB_PRIVATE_KEY_PEM","SYNC_GITHUB_MEMBERSHIP_ENABLED","SYNC_GITHUB_ADMIN_TEAM","SYNC_CLOUDFLARE_ACCOUNT_ID","SYNC_CLOUDFLARE_TOKEN","SYNC_INTERVAL_MINUTES"]|map(. as $key|{name:$key,valueFrom:{secretKeyRef:{name:"portal-inventory",key:$key,optional:true}}}))),resources:{requests:{cpu:"25m",memory:"64Mi"},limits:{cpu:"500m",memory:"256Mi"}},securityContext:{allowPrivilegeEscalation:false,readOnlyRootFilesystem:true,runAsNonRoot:true,runAsUser:1000,runAsGroup:1000,capabilities:{drop:["ALL"]}},volumeMounts:[{name:"tmp-inventory",mountPath:"/tmp"}],readinessProbe:{exec:{command:["node","apps/api/src/features/inventory/healthcheck.ts"]},periodSeconds:10,timeoutSeconds:5},livenessProbe:{exec:{command:["node","apps/api/src/features/inventory/healthcheck.ts"]},initialDelaySeconds:180,timeoutSeconds:5,periodSeconds:30,failureThreshold:3}} else {name:"inventory","$patch":"delete"} end)],volumes:[{name:"tmp-inventory",emptyDir:{sizeLimit:"64Mi"}}]}}}}' > "$root/state/portal-release-patch.json"
 "${k[@]}" patch deployment/portal --type=strategic --patch-file "$root/state/portal-release-patch.json"
 "${k[@]}" scale deployment portal --replicas="$replicas"
fi
"${k[@]}" rollout status "deployment/$project" --timeout=300s
$online || "$root/bin/tunnel-route.sh" "$project" k8s
if [[ $project == web ]]; then health=https://hsulab.net/healthz; else health=https://portal.hsulab.net/health; fi
# The provider, tunnel route and public endpoint must work before success is recorded.
curl -fsS --connect-timeout 5 --max-time 10 --retry 8 --retry-delay 2 --retry-all-errors -o /dev/null "$health"
if [[ $project == portal ]]; then
 curl -fsS --connect-timeout 5 --max-time 10 --retry 8 --retry-delay 2 --retry-all-errors -o /dev/null https://portal.hsulab.net/.well-known/openid-configuration
fi
previous="$root/state/$repo.json"
[[ ! -f $previous ]] || cp "$previous" "$root/state/$repo.previous.json"
jq -n --arg version "$version" --arg image "$image" --arg dashboard "$dashboard" --arg actor "$actor" '{version:$version,image:$image,dashboard:$dashboard,actor:$actor}' > "$previous"
if [[ $project == web ]]; then
 sed -i "s|^WEB_IMAGE=.*|WEB_IMAGE=$image|" "$root/config/images.env"
else
 sed -i "s|^PORTAL_IMAGE=.*|PORTAL_IMAGE=$image|;s|^DASHBOARD_IMAGE=.*|DASHBOARD_IMAGE=$dashboard|" "$root/config/images.env"
fi
if [[ $project == portal ]]; then
 jq --slurpfile patch "$root/state/portal-release-patch.json" --arg image "$image" --arg dashboard "$dashboard" '(.items[]|select(.kind=="Deployment" and .metadata.name=="portal")|.spec.template.spec.containers) |= (map(select(.name!="inventory")) | map(if .name=="api" then .image=$image elif .name=="dashboard" then .image=$dashboard else . end)) + [$patch[0].spec.template.spec.containers[]|select(.name=="inventory" and ."$patch"!="delete")]' "$root/config/workloads.json" > "$root/config/workloads.json.next"
else
 jq --arg image "$image" '(.items[]|select(.kind=="Deployment" and .metadata.name=="web")|.spec.template.spec.containers[]|select(.name=="app")|.image)=$image | (.items[]|select(.kind=="Deployment" and .metadata.name=="web-worker")|.spec.template.spec.containers[0].image)=$image' "$root/config/workloads.json" > "$root/config/workloads.json.next"
fi
mv "$root/config/workloads.json.next" "$root/config/workloads.json"
# Per-release Job specs and migration logs are history: keep 30 days of them.
find "$root/state" -maxdepth 1 -type f \( -name 'warm-*' -o -name 'migrate-*' -o -name 'plan-*' \) -mtime +30 -delete
echo "K8s release deployed: $repo $version $image"
