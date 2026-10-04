#!/usr/bin/env bash
set -euo pipefail
umask 077
project=${1:-}; mode=${2:-}
[[ $project == web || $project == portal ]] || exit 2
[[ $mode == maintenance || $mode == k8s ]] || exit 2
if [[ $project == web ]]; then host=hsulab.net; else host=protal.hsulab.net; fi
if [[ $mode == maintenance ]]; then service=http_status:503; else service="http://$project.hsulab-production.svc.cluster.local:8080"; fi
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
account=$(kubectl -n cloudflare-tunnel-ingress-controller get secret cloudflare-api -o jsonpath='{.data.cloudflare-account-id}' | base64 -d)
token=$(kubectl -n cloudflare-tunnel-ingress-controller get secret cloudflare-api -o jsonpath='{.data.api-token}' | base64 -d)
printf 'header = "Authorization: Bearer %s"\nheader = "Content-Type: application/json"\n' "$token" > "$dir/curl.conf"
unset token
endpoint="https://api.cloudflare.com/client/v4/accounts/$account/cfd_tunnel/b80a2370-5280-4c46-aafc-7489fabb6c82/configurations"
curl -fsS --connect-timeout 5 --max-time 20 -K "$dir/curl.conf" "$endpoint" > "$dir/current.json"
jq -e '.success == true' "$dir/current.json" >/dev/null
jq -e --arg host "$host" '[.result.config.ingress[]|select(.hostname==$host)]|length==1' "$dir/current.json" >/dev/null
jq --arg host "$host" --arg service "$service" '{config:(.result.config|.ingress|=map(if .hostname==$host then .service=$service else . end))}' "$dir/current.json" > "$dir/next.json"
curl -fsS --connect-timeout 5 --max-time 20 -K "$dir/curl.conf" -X PUT --data-binary @"$dir/next.json" "$endpoint" > "$dir/result.json"
jq -e '.success == true' "$dir/result.json" >/dev/null
echo "$host route: $mode"
