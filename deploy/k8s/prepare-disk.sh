#!/usr/bin/env bash
set -euo pipefail
# Only the new, uniquely identified VM 111 disk. Never select /dev/sdX by order.
disk=/dev/disk/by-id/scsi-SQEMU_QEMU_HARDDISK_HSULABDATA20261004
[[ -b "$disk" && $(lsblk -dn -o SERIAL "$disk") == HSULABDATA20261004 ]] || exit 1
size=$(blockdev --getsize64 "$disk")
[[ $size == 137438953472 || $size == 274877906944 ]] || exit 1
if ! blkid "$disk" >/dev/null; then
  [[ -z $(lsblk -n -o MOUNTPOINTS "$disk") ]] || exit 1
  [[ -z $(wipefs --no-act --output TYPE --noheadings "$disk") ]] || exit 1
  mkfs.ext4 -L HSULAB_DATA_KEEP "$disk"
fi
[[ $(blkid -s LABEL -o value "$disk") == HSULAB_DATA_KEEP ]] || exit 1
mkdir -p /srv/hsulab-data
uuid=$(blkid -s UUID -o value "$disk")
cp -n /etc/fstab /etc/fstab.before-hsulab-20261004
if ! grep -q "UUID=$uuid " /etc/fstab; then
  printf 'UUID=%s /srv/hsulab-data ext4 defaults 0 2\n' "$uuid" >> /etc/fstab
fi
mountpoint -q /srv/hsulab-data || mount /srv/hsulab-data
[[ $(findmnt -n -o UUID /srv/hsulab-data) == "$uuid" ]] || exit 1
for project in web portal; do mkdir -p "/srv/hsulab-data/$project/postgresql-17" "/srv/hsulab-data/$project/s3"; done
printf '%s\n' 'HsuLab production data. Retain PVCs. Do not erase, prune or repurpose this disk.' > /srv/hsulab-data/DO-NOT-DELETE.txt
df -h /srv/hsulab-data
