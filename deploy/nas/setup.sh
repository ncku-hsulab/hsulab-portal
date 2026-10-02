#!/usr/bin/env bash
set -euo pipefail
umask 077
cd "$(dirname "$0")"
export PATH="/usr/local/bin:$PATH"
[[ $(id -u) == 0 ]] || { echo "Run setup with NAS administrator privileges." >&2; exit 1; }
root=${HSULAB_ROOT:-/volume1/hsulab-services}
test -f "$root/settings.env"
test -f "$root/secrets/infra.env"
set -a
# shellcheck source=/dev/null
source "$root/settings.env"
# shellcheck source=/dev/null
source "$root/secrets/infra.env"
set +a
[[ "$HSULAB_ROOT" == "$root" ]] || exit 1
peer=$TUNNEL_IP
case ${TUNNEL_MODE:-nas} in
  nas) ;;
  udm)
    : "${UDM_IP:?}" "${NAS_LAN_IP:?}" "${TRAEFIK_LAN_PORT:?}"
    peer=$UDM_IP
    ;;
  *) echo "Unknown TUNNEL_MODE" >&2; exit 1 ;;
esac
docker info >/dev/null
mkdir -p "$root/config/traefik" "$root/bin" "$root/state" "$root/releases" "$root/backups"
for record in \
  'hsulab-web-postgresql-17-DO-NOT-DELETE:hsulab-web/postgresql/17' \
  'hsulab-protal-postgresql-17-DO-NOT-DELETE:hsulab-protal/postgresql/17' \
  'hsulab-web-s3-DO-NOT-DELETE:hsulab-web/s3' \
  'hsulab-protal-s3-DO-NOT-DELETE:hsulab-protal/s3'; do
  name=${record%%:*}
  directory="$root/persistent/${record#*:}"
  mkdir -p "$directory"
  if docker volume inspect "$name" >/dev/null 2>&1; then
    [[ $(docker volume inspect "$name" --format '{{index .Options "device"}}') == "$directory" ]] || { echo "Existing volume path mismatch: $name" >&2; exit 1; }
  else
    docker volume create --driver local --opt type=none --opt o=bind --opt "device=$directory" \
      --label hsulab.preserve=true --label hsulab.purpose=persistent-data "$name"
  fi
done
chown 10001:10001 "$root/persistent/hsulab-web/s3"
chown 10001:10001 "$root/persistent/hsulab-protal/s3"
cp compose.yaml "$root/config/compose.yaml"
if [[ ${TUNNEL_MODE:-nas} == udm ]]; then cp udm.yaml "$root/config/udm.yaml"; fi
sed "s|172.29.47.3/32|$peer/32|" routes.yaml > "$root/config/traefik/routes.yaml.next"
mv "$root/config/traefik/routes.yaml.next" "$root/config/traefik/routes.yaml"
install -m 700 deploy.sh "$root/bin/deploy.sh"
install -m 700 receive-release.sh "$root/bin/receive-release.sh"
infra=(docker compose --env-file "$root/settings.env" --env-file "$root/secrets/infra.env" -f "$root/config/compose.yaml")
if [[ ${TUNNEL_MODE:-nas} == udm ]]; then infra+=(-f "$root/config/udm.yaml"); fi
"${infra[@]}" config --quiet
for service in web-postgres portal-postgres rustfs portal-rustfs traefik; do
  "${infra[@]}" up -d --wait --wait-timeout 120 "$service"
done
"${infra[@]}" run --rm s3-init </dev/null
"${infra[@]}" run --rm portal-s3-init </dev/null
if [[ ${TUNNEL_MODE:-nas} == udm ]]; then
  "${infra[@]}" stop cloudflared
  echo "UDM Tunnel origin: http://$NAS_LAN_IP:$TRAEFIK_LAN_PORT (peer $UDM_IP only)."
elif [[ -s "$root/secrets/tunnel-token" ]]; then
  "${infra[@]}" up -d cloudflared
else
  echo "Tunnel pending: place its token in $root/secrets/tunnel-token (mode 600)."
fi
echo "Persistent NAS infrastructure prepared. Configure restricted hosted-runner SSH separately."
