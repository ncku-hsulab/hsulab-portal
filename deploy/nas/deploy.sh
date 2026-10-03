#!/usr/bin/env bash
set -euo pipefail
umask 077
project=${1:-}
version=${2:-}
image=${3:-}
source_compose=${4:-}
dashboard=${5:-}
[[ "$project" == hsulab-web || "$project" == hsulab-protal ]] || exit 2
[[ "$version" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 2
[[ "$image" =~ ^ghcr.io/ncku-hsulab/$project@sha256:[a-f0-9]{64}$ ]] || exit 2
if [[ "$project" == hsulab-protal ]]; then
  [[ "$dashboard" =~ ^ghcr.io/ncku-hsulab/hsulab-protal-dashboard@sha256:[a-f0-9]{64}$ ]] || exit 2
fi
test -f "$source_compose"
root=${HSULAB_ROOT:-/volume1/hsulab-services}
set -a
# shellcheck source=/dev/null
source "$root/settings.env"
# shellcheck source=/dev/null
source "$root/secrets/infra.env"
set +a
[[ "$HSULAB_ROOT" == "$root" ]] || { echo "Storage root mismatch" >&2; exit 1; }
# ponytail: serialize both apps on this NAS; per-app locks if deployment throughput matters.
exec 9>"$root/deploy.lock"
flock -w 900 9
infra=(docker compose --env-file "$root/settings.env" --env-file "$root/secrets/infra.env" -f "$root/config/compose.yaml")
if [[ ${TUNNEL_MODE:-nas} == udm ]]; then infra+=(-f "$root/config/udm.yaml"); fi
release_dir="$root/releases/$project/$version"
mkdir -p "$release_dir" "$root/backups/$project" "$root/state"
export APP_IMAGE="$image" DASHBOARD_IMAGE="$dashboard"
cp "$source_compose" "$release_dir/compose.yaml"
printf 'APP_IMAGE=%s\nDASHBOARD_IMAGE=%s\nRELEASE_VERSION=%s\n' "$image" "$dashboard" "$version" > "$release_dir/images.env"
app=(docker compose --env-file "$root/settings.env" --env-file "$release_dir/images.env" -p "$project" -f "$release_dir/compose.yaml")
"${app[@]}" config --quiet
"${app[@]}" pull
if [[ "$project" == hsulab-web ]]; then
  database_service=web-postgres
  database_name=hsulab_web
  app_service=app
  migrate=db:migrate
  s3_service=rustfs
  s3_init=s3-init
else
  database_service=portal-postgres
  database_name=hsulab_protal
  app_service=api
  migrate=db:deploy
  s3_service=portal-rustfs
  s3_init=portal-s3-init
fi
"${infra[@]}" exec -T "$database_service" pg_isready -U "$database_name" -d "$database_name"
"${app[@]}" stop
phase=backup
s3_stopped=false
on_exit() {
  status=$?
  if $s3_stopped; then "${infra[@]}" start "$s3_service" || true; fi
  if (( status != 0 )); then
    echo "Deployment failed during $phase; previous successful state is unchanged." >&2
    # Before migration, restarting the existing containers is safe. After migration, require review.
    if [[ "$phase" == backup ]]; then "${app[@]}" start || true; fi
    if [[ "$phase" != backup ]]; then "${app[@]}" stop || true; fi
    echo "Backups: $root/backups/$project. Never restore a database automatically." >&2
  fi
}
trap on_exit EXIT
stamp="$(date -u +%Y%m%dT%H%M%SZ)-$version"
backup="$root/backups/$project/$stamp"
mkdir "$backup"
"${infra[@]}" exec -T "$database_service" pg_dump -U "$database_name" -d "$database_name" -Fc > "$backup/database.dump.partial"
test -s "$backup/database.dump.partial"
mv "$backup/database.dump.partial" "$backup/database.dump"
"${infra[@]}" exec -T "$database_service" pg_restore --list < "$backup/database.dump" > "$backup/database.contents"
"${infra[@]}" stop "$s3_service"
s3_stopped=true
tar -C "$root/persistent/$project" -cf "$backup/s3.tar.partial" s3
mv "$backup/s3.tar.partial" "$backup/s3.tar"
"${infra[@]}" start "$s3_service"
s3_stopped=false
"${infra[@]}" run --rm "$s3_init" </dev/null
phase=migration
# A migration has no HTTP server; do not repeatedly spawn application health probes.
printf 'services:\n  %s:\n    healthcheck:\n      disable: true\n' "$app_service" > "$release_dir/migration.yaml"
"${app[@]}" -f "$release_dir/migration.yaml" run --rm -T --no-deps "$app_service" bun run "$migrate" </dev/null
phase=healthcheck
"${app[@]}" up -d --wait --wait-timeout 120
"${infra[@]}" exec -T "$database_service" psql -U "$database_name" -d "$database_name" -v ON_ERROR_STOP=1 -c 'SELECT 1' >/dev/null
cp "$root/state/$project.env" "$root/state/$project.previous.env" 2>/dev/null || true
cp "$release_dir/images.env" "$root/state/$project.env.next"
mv "$root/state/$project.env.next" "$root/state/$project.env"
date -u +%FT%TZ > "$release_dir/deployed-at"
echo "$project $version deployed: immutable image, verified backup, migrations and container health passed."
