#!/usr/bin/env bash
set -euo pipefail
umask 077
mode=${1:-hourly}
[[ $mode == hourly || $mode == daily ]] || exit 2
exec 8>/exports/.backup-job.lock
flock -w 600 8
stage=$(mktemp -d /exports/.partial.XXXXXX)
trap 'rm -rf "$stage"' EXIT
stamp=$(date -u +%Y%m%dT%H%M%SZ)
for project in web umami portal connect; do
 host="$project-postgres"
 case $project in
  web) db=hsulab_web; user=$db; password=$WEB_DB_PASSWORD ;;
  # Umami's own database on the website instance, dumped by that instance's superuser.
  umami) db=hsulab_umami; user=hsulab_web; password=$WEB_DB_PASSWORD; host=web-postgres ;;
  portal) db=hsulab_portal; user=$db; password=$PORTAL_DB_PASSWORD ;;
  # HsuLab Connect has its own database and role on the Portal PostgreSQL instance.
  connect) db=connect; user=connect; password=${CONNECT_DB_PASSWORD:-}; host=portal-postgres ;;
 esac
 # Connect is optional: without its Secret there is nothing to dump. A set password that fails
 # or yields an empty dump still fails the run below.
 if [[ $project == connect && -z $password ]]; then
  echo "connect: database dump skipped (CONNECT_DB_PASSWORD is not set)"
  continue
 fi
 # Wait for fresh-pod CNI readiness, then create the database snapshot once.
 for ((attempt=0; attempt<30; attempt++)); do
  pg_isready -q -h "$host" -U "$user" -d "$db" && break
  sleep 1
 done
 PGCONNECT_TIMEOUT=5 PGPASSWORD=$password pg_dump -h "$host" -U "$user" -d "$db" -Fc > "$stage/$project.dump"
 test -s "$stage/$project.dump"
 pg_restore --list "$stage/$project.dump" > "$stage/$project.contents"
done
unset password
if [[ $mode == daily ]]; then
 node /backup/export-s3.mjs > "$stage/s3-export.log"
 node /backup/backup-recovery.mjs "$stage"
fi
printf '{"createdAt":"%s","mode":"%s","namespace":"hsulab-production"}\n' "$stamp" "$mode" > "$stage/backup.json"
(cd "$stage" && sha256sum *.dump > SHA256SUMS)
archive="/exports/$stamp-$mode.cms"
paths=(-C "$stage" .)
if [[ $mode == daily ]]; then paths+=(-C /exports current); fi
tar -czf - "${paths[@]}" | openssl cms -encrypt -binary -stream -aes-256-gcm -outform DER -out "$archive.partial" /backup-target/backup-public.pem
mv "$archive.partial" "$archive"
size=$(stat -c %s "$archive")
checksum=$(sha256sum "$archive" | cut -d ' ' -f 1)
# Create the temporary key after sealing the payload. Daily recovery includes
# its encrypted Secret; the decrypting private key is never available here.
# The forced receiver accepts backup uploads, not a deployment or shell.
cp /backup-target/transfer-key "$stage/transfer-key"
chmod 600 "$stage/transfer-key"
ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o UserKnownHostsFile=/backup-target/known-hosts -i "$stage/transfer-key" "$BACKUP_USER@$BACKUP_HOST" "store $mode $stamp $size $checksum" < "$archive"
mkdir -p /exports/state
printf '%s\n' "$stamp" > "/exports/state/last-$mode-backup.next"
mv "/exports/state/last-$mode-backup.next" "/exports/state/last-$mode-backup"
rm "$archive"
echo "Encrypted $mode backup acknowledged: $stamp"
