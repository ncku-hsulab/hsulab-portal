#!/usr/bin/env bash
set -euo pipefail
umask 077
IFS=' ' read -r action mode stamp size checksum extra <<< "${1:-}"
[[ $action == store && ($mode == hourly || $mode == daily) && $stamp =~ ^[0-9]{8}T[0-9]{6}Z$ && $size =~ ^[0-9]{1,12}$ && $checksum =~ ^[a-f0-9]{64}$ && -z ${extra:-} ]] || exit 2
(( size > 0 && size <= 75161927680 )) || exit 2
root=/volume1/hsulab-backups/hsulab-production-DO-NOT-DELETE
mkdir -p "$root/$mode"
chmod 700 "$root" "$root/$mode"
target="$root/$mode/$stamp.cms"
[[ ! -e $target ]] || exit 2
head -c "$size" > "$target.partial"
[[ $(stat -c %s "$target.partial") == "$size" ]] || exit 1
[[ $(sha256sum "$target.partial" | cut -d ' ' -f 1) == "$checksum" ]] || exit 1
mv "$target.partial" "$target"
echo "Stored encrypted $mode backup: $stamp"
# Only this dedicated, sealed backup directory is subject to the 30-day retention.
find "$root/$mode" -maxdepth 1 -type f -name '????????T??????Z.cms' -mtime +30 -delete
