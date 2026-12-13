#!/usr/bin/env bash
# HsuLab Connect release step, called by receive-release.sh after the shared warm-up.
# Connect is a distroless Go service with goose migrations, so its sequence is always the
# stopped-writer flow: stop all serving Deployments, back up while they are stopped,
# migrate once in a bounded Job, then roll them to the new image. Called as:
#   connect-release.sh VERSION IMAGE ACTOR
set -euo pipefail
umask 077
version=${1:-}
image=${2:-}
actor=${3:-}
[[ $version =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ && $image =~ ^ghcr.io/ncku-hsulab/hsulab-connect@sha256:[a-f0-9]{64}$ && $actor =~ ^[a-zA-Z0-9-]{1,39}$ ]] || exit 2
root=/opt/hsulab
k=(kubectl -n hsulab-production)
serving=(connect-api connect-relay)
replicas=1
hosts=(connect.hsulab.net)

wait_gone() {
 local name=$1
 if [[ -n $("${k[@]}" get pods -l "app=$name" -o name) ]]; then
  "${k[@]}" wait --for=delete pod -l "app=$name" --timeout=90s
 fi
}

resume() {
 for name in "${serving[@]}"; do "${k[@]}" scale deployment "$name" --replicas="$replicas"; done
 for name in "${serving[@]}"; do "${k[@]}" rollout status "deployment/$name" --timeout=180s; done
}

# Migrations run as the schema owner; the serving role `connect` (connect-runtime) has DML only
# (db-roles.sql). Without the owner Secret the Job could not start, so check it before stopping anything.
owner_secret=connect-db-owner
"${k[@]}" get secret "$owner_secret" >/dev/null || { echo "Secret $owner_secret is missing; nothing was changed." >&2; exit 1; }

# The first release can precede creation of either edge Deployment. Only skip
# NotFound. A failed lookup must stop the release before scaling anything.
for name in connect-gateway connect-web-terminal; do
 existing=$("${k[@]}" get deployment "$name" --ignore-not-found -o name)
 if [[ -n $existing ]]; then serving+=("$name"); fi
done

# 1. Freeze writers. The relay holds the live control connections, so it stops as well.
for name in "${serving[@]}"; do "${k[@]}" scale deployment "$name" --replicas=0; done
for name in "${serving[@]}"; do wait_gone "$name"; done

# 2. Recovery point while stopped. Failure before migration resumes the unchanged release.
if ! "$root/bin/run-backup-job.sh" daily; then
 resume
 echo 'Backup was not acknowledged; previous HsuLab Connect release resumed without migration.' >&2
 exit 1
fi

# 3. One bounded migration Job. Distroless images have no shell, so the Job runs the binary only.
digest=${image##*@sha256:}
job="migrate-connect-${digest:0:40}"
jq -n --arg job "$job" --arg image "$image" --arg secret "$owner_secret" '{apiVersion:"batch/v1",kind:"Job",metadata:{name:$job,namespace:"hsulab-production",labels:{app:"connect-migration"}},spec:{backoffLimit:0,activeDeadlineSeconds:300,ttlSecondsAfterFinished:3600,template:{metadata:{labels:{app:"connect-migration"}},spec:{nodeSelector:{"kubernetes.io/hostname":"k8s-control-plane"},restartPolicy:"Never",automountServiceAccountToken:false,securityContext:{seccompProfile:{type:"RuntimeDefault"}},imagePullSecrets:[{name:"ghcr-pull-secret"}],containers:[{name:"migration",image:$image,imagePullPolicy:"IfNotPresent",command:["/usr/local/bin/hsulab-connect","migrate"],env:[{name:"CONNECT_MIGRATIONS_DIR",value:"/migrations"},{name:"CONNECT_DATABASE_URL",valueFrom:{secretKeyRef:{name:$secret,key:"DATABASE_URL"}}}],resources:{requests:{cpu:"50m",memory:"64Mi"},limits:{cpu:"1",memory:"256Mi"}},securityContext:{allowPrivilegeEscalation:false,readOnlyRootFilesystem:true,runAsNonRoot:true,runAsUser:65532,runAsGroup:65532,capabilities:{drop:["ALL"]}}}]}}}}' > "$root/state/$job.json"
if "${k[@]}" get job "$job" >/dev/null 2>&1; then
 # An earlier attempt of this exact image already completed: migration runs exactly once.
 [[ $("${k[@]}" get job "$job" -o jsonpath='{.status.succeeded}') == 1 ]] || { echo 'Existing Connect migration failed; review before retrying.' >&2; exit 1; }
else
 "${k[@]}" create -f "$root/state/$job.json"
fi
# Stop at the first of complete or failed, rather than waiting out the deadline after a failure.
for _ in $(seq 1 165); do
 status=$("${k[@]}" get "job/$job" -o jsonpath='{.status.succeeded}/{.status.failed}')
 [[ $status == 1/* || $status == */1 ]] && break
 sleep 2
done
"${k[@]}" logs "job/$job" > "$root/state/$job.log" 2>&1 || true
if [[ $("${k[@]}" get "job/$job" -o jsonpath='{.status.succeeded}') != 1 ]]; then
 echo 'Connect migration failed; the release stays stopped. Backups are on NAS.' >&2
 exit 1
fi
"${k[@]}" logs "job/$job" > "$root/state/$job.log"

# 4. Roll all discovered Deployments to the same image, then bring them back.
for name in "${serving[@]}"; do
 case "$name" in
  connect-api) container=api ;;
  connect-relay) container=relay ;;
  connect-gateway|connect-web-terminal) container=edge ;;
 esac
 "${k[@]}" set image "deployment/$name" "$container=$image"
done
resume

# 5. Public proof before the receipt: the API answers on its real hostname (an unauthenticated
# request is refused with 401 rather than failing with a server error).
for host in "${hosts[@]}"; do
 code=$(curl -sS -o /dev/null -w '%{http_code}' --connect-timeout 5 --max-time 10 --retry 8 --retry-delay 2 --retry-all-errors "https://$host/api/v1/machines")
 [[ $code == 401 || $code == 200 || $code == 403 ]] || { echo "Connect public check failed: $host ($code)" >&2; exit 1; }
done

# 6. Record the release for backups and Flux acknowledgement.
previous="$root/state/hsulab-connect.json"
[[ ! -f $previous ]] || cp "$previous" "$root/state/hsulab-connect.previous.json"
jq -n --arg version "$version" --arg image "$image" --arg actor "$actor" '{version:$version,image:$image,dashboard:"",actor:$actor}' > "$previous"
if grep -q '^CONNECT_IMAGE=' "$root/config/images.env"; then
 sed -i "s|^CONNECT_IMAGE=.*|CONNECT_IMAGE=$image|" "$root/config/images.env"
else
 printf 'CONNECT_IMAGE=%s\n' "$image" >> "$root/config/images.env"
fi
echo "K8s release deployed: hsulab-connect $version $image"
