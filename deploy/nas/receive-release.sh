#!/usr/bin/env bash
set -euo pipefail
umask 077
project=${1:-}
[[ "$project" == hsulab-web || "$project" == hsulab-protal ]] || exit 2
root=${HSULAB_ROOT:-/volume1/hsulab-services}
if [[ -f "$root/state/deployment-target" && $(cat "$root/state/deployment-target") == k8s ]]; then
  if [[ $project == hsulab-web ]]; then key=web; else key=portal; fi
  # The destination key also forces one project receiver. Forward stdin unchanged.
  exec ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes \
    -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 \
    -o UserKnownHostsFile="$root/config/k8s-known-hosts" \
    -i "$root/secrets/$key-k8s-deploy-key" nckusoc@10.70.50.1
fi
test -r "$root/config/$project.yaml"
test -x "$root/bin/deploy.sh"
# The SSH key forces this command and fixes the project. No remote shell or Compose upload.
IFS= read -r -n 100 version
if [[ "$version" == check ]]; then
  echo "SSH deployment entry point ready: $project"
  exit 0
fi
IFS= read -r -n 200 image
IFS= read -r -n 200 dashboard
IFS= read -r -n 100 actor
IFS= read -r -n 8192 token
if IFS= read -r -n 1 extra || [[ -n "$extra" ]]; then exit 2; fi
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
[[ "$image" =~ ^ghcr.io/ncku-hsulab/$project@sha256:[a-f0-9]{64}$ ]] || exit 2
if [[ "$project" == hsulab-protal ]]; then
  [[ "$dashboard" =~ ^ghcr.io/ncku-hsulab/hsulab-protal-dashboard@sha256:[a-f0-9]{64}$ ]] || exit 2
else
  [[ -z "$dashboard" ]] || exit 2
fi
# GitHub installation tokens can contain a JWT (dots and base64url hyphens).
# Treat them as opaque bounded input passed only to docker login on stdin.
[[ "$actor" =~ ^[a-zA-Z0-9-]{1,39}$ && "$token" =~ ^[a-zA-Z0-9_.-]+$ && ${#token} -lt 8192 ]] || exit 2
export DOCKER_CONFIG
DOCKER_CONFIG=$(mktemp -d)
trap 'rm -rf "$DOCKER_CONFIG"' EXIT
printf '%s' "$token" | docker login ghcr.io --username "$actor" --password-stdin
unset token
"$root/bin/deploy.sh" "$project" "$version" "$image" "$root/config/$project.yaml" "$dashboard" </dev/null
