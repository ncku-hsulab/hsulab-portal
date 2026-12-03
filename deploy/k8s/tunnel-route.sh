#!/usr/bin/env bash
set -euo pipefail
umask 077
project=${1:-}; mode=${2:-}
[[ $project == web || $project == portal ]] || exit 2
[[ $mode == maintenance || $mode == k8s ]] || exit 2
if [[ $project == web ]]; then host=hsulab.net; else host=portal.hsulab.net; fi
route=$(kubectl -n hsulab-production get ingressroute hsulab-public --ignore-not-found -o json)
if [[ -n $route ]]; then
 # The shared Traefik IngressRoute: every rule for this host must reach this project's Service.
 jq -e --arg host "$host" --arg project "$project" '
   [.spec.routes[] | select(.match | startswith("Host(`" + $host + "`)"))] as $rules |
   ($rules | length) > 0 and
   ($rules | all(.services == [{name: $project, port: 8080}]))
 ' <<< "$route" >/dev/null || { echo "Unexpected public IngressRoute for $host." >&2; exit 1; }
 # On direct ingress, the receiver stops and restores Service endpoints for maintenance.
 echo "$host route: Traefik IngressRoute ($mode)"
 exit 0
fi
ingress=$(kubectl -n hsulab-production get ingress hsulab-public --ignore-not-found -o json)
if [[ -n $ingress ]]; then
 jq -e --arg host "$host" --arg project "$project" '
   .spec.ingressClassName == "traefik" and
   ([.spec.rules[] | select(.host == $host) | .http.paths[]] |
     length == 1 and .[0].path == "/" and .[0].pathType == "Prefix" and
     .[0].backend.service.name == $project and .[0].backend.service.port.number == 8080)
 ' <<< "$ingress" >/dev/null || { echo "Unexpected public Ingress for $host." >&2; exit 1; }
 # On direct ingress, the receiver stops and restores Service endpoints for maintenance.
 echo "$host route: Kubernetes Ingress ($mode)"
 exit 0
fi
if [[ $mode == maintenance ]]; then service=http_status:503; else service="http://$project.hsulab-production.svc.cluster.local:8080"; fi
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
account=$(kubectl -n cloudflare-tunnel-ingress-controller get secret cloudflare-api -o jsonpath='{.data.cloudflare-account-id}' | base64 -d)
token=$(kubectl -n cloudflare-tunnel-ingress-controller get secret cloudflare-api -o jsonpath='{.data.api-token}' | base64 -d)
printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "$token" > "$dir/curl.conf"
unset token
endpoint="https://api.cloudflare.com/client/v4/accounts/$account/cfd_tunnel/b80a2370-5280-4c46-aafc-7489fabb6c82/configurations"

retry_request() {
 local code=$1 status=$2 phase=$3 attempt=$4
 case "$code:$status" in
  5:*|6:*|7:*|28:*|35:*|52:*|55:*|56:*|22:429|22:500|22:502|22:503|22:504) ;;
  *) echo "Tunnel route $phase failed; no automatic retry." >&2; return 1 ;;
 esac
 (( attempt < 3 )) || { echo "Tunnel route $phase exhausted three attempts." >&2; return 1; }
 echo "Tunnel route $phase interrupted; rechecking current configuration." >&2
 sleep "$((attempt * 2))"
}

for attempt in 1 2 3; do
 # A timed-out PUT may have succeeded. Always read fresh configuration before
 # retrying so unrelated route changes are preserved and an applied route is
 # accepted without another write.
 if status=$(curl -fsS --connect-timeout 5 --max-time 20 -K "$dir/curl.conf" -o "$dir/current.json" -w '%{http_code}' "$endpoint"); then
  jq -e '.success == true' "$dir/current.json" >/dev/null
  jq -e --arg host "$host" '[.result.config.ingress[]|select(.hostname==$host)]|length==1' "$dir/current.json" >/dev/null
  if jq -e --arg host "$host" --arg service "$service" '.result.config.ingress[]|select(.hostname==$host)|.service==$service' "$dir/current.json" >/dev/null; then
   echo "$host route: $mode"
   exit 0
  fi
 else
  code=$?
  retry_request "$code" "$status" read "$attempt" || exit "$code"
  continue
 fi
 jq --arg host "$host" --arg service "$service" '{config:(.result.config|.ingress|=map(if .hostname==$host then .service=$service else . end))}' "$dir/current.json" > "$dir/next.json"
 if status=$(curl -fsS --connect-timeout 5 --max-time 20 -K "$dir/curl.conf" -X PUT --data-binary @"$dir/next.json" -o "$dir/result.json" -w '%{http_code}' "$endpoint"); then
  jq -e --arg host "$host" --arg service "$service" '.success == true and ([.result.config.ingress[]|select(.hostname==$host)]|length==1) and ([.result.config.ingress[]|select(.hostname==$host and .service==$service)]|length==1)' "$dir/result.json" >/dev/null
  echo "$host route: $mode"
  exit 0
 else
  code=$?
  retry_request "$code" "$status" update "$attempt" || exit "$code"
 fi
done
exit 1
