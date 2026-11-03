#!/usr/bin/env bash
set -euo pipefail
umask 077
mode=${1:-hourly}
[[ $mode == hourly || $mode == daily ]] || exit 2
root=/opt/hsulab
[[ $(findmnt -n -o LABEL /srv/hsulab-data) == HSULAB_DATA_KEEP ]] || exit 1
exec 8>"$root/backup.lock"
flock -w 600 8
stage=$(mktemp -d /srv/hsulab-data/backup-export/.partial.XXXXXX)
trap 'rm -rf "$stage"' EXIT
stamp=$(date -u +%Y%m%dT%H%M%SZ)
k=(kubectl -n hsulab-production)
for project in web portal; do
 if [[ $project == web ]]; then db=hsulab_web; else db=hsulab_portal; fi
 "${k[@]}" exec "$project-postgres-0" -- pg_dump -U "$db" -d "$db" -Fc > "$stage/$project.dump"
 test -s "$stage/$project.dump"
 "${k[@]}" exec -i "$project-postgres-0" -- pg_restore --list < "$stage/$project.dump" > "$stage/$project.contents"
done
if [[ $mode == daily ]]; then
 pod=$("${k[@]}" get pod -l app=backup-export -o jsonpath='{.items[0].metadata.name}')
 "${k[@]}" exec "$pod" -- node /backup/export-s3.mjs > "$stage/s3-export.log"
 cp "$root/secrets/runtime-secrets.json" "$stage/runtime-secrets.json"
 cp "$root/config/workloads.json" "$stage/workloads.json"
 cp "$root/config/images.env" "$stage/images.env"
fi
printf '{"createdAt":"%s","mode":"%s","namespace":"hsulab-production"}\n' "$stamp" "$mode" > "$stage/backup.json"
(cd "$stage" && sha256sum *.dump > SHA256SUMS)
archive="/srv/hsulab-data/backup-export/$stamp-$mode.cms"
# CMS uses authenticated AES-GCM; -stream avoids buffering a large S3 archive in RAM.
paths=(-C "$stage" .)
if [[ $mode == daily ]]; then paths+=(-C /srv/hsulab-data/backup-export current); fi
tar -czf - "${paths[@]}" | openssl cms -encrypt -binary -stream -aes-256-gcm -outform DER -out "$archive.partial" "$root/config/backup-public.pem"
mv "$archive.partial" "$archive"
size=$(stat -c %s "$archive")
checksum=$(sha256sum "$archive" | cut -d ' ' -f 1)
ssh -T -o BatchMode=yes -o IdentitiesOnly=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o UserKnownHostsFile="$root/config/nas-known-hosts" -i "$root/secrets/nas-backup-key" henry753951@10.70.0.46 "store $mode $stamp $size $checksum" < "$archive"
printf '%s\n' "$stamp" > "$root/state/last-$mode-backup"
# A NAS acknowledgement is required before removing this exact local transfer file.
rm "$archive"
echo "NAS backup acknowledged: $stamp-$mode"
