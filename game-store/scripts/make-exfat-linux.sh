#!/bin/bash
# Linux port of make-exfat.sh: packs an app folder into the exFAT image
# ShadowMountPlus mounts: folder content at image root, 64 KiB clusters,
# 512-byte sectors (SMP refuses other geometries).
set -euo pipefail

src=${1:?usage: make-exfat-linux.sh <app dir> <image>}
image=${2:?usage: make-exfat-linux.sh <app dir> <image>}
src=$(readlink -f "$src")
[[ -d $src ]] || { echo "not a dir: $src" >&2; exit 2; }
CLUSTER=65536

# Estimate size: each file takes whole clusters, plus a bit of headroom.
files=$(find "$src" -type f | wc -l | tr -d ' ')
data=$(find "$src" -type f -exec stat -c %s {} + | awk -v c=$CLUSTER '{b += int(($1 + c - 1) / c) * c} END {print b + 0}')
mib=$(( (data + files * CLUSTER) * 5 / 4 / 1048576 + 64 ))

echo "Packing $files files into $mib MiB exFAT image"
rm -f "$image"
truncate -s ${mib}M "$image"
/sbin/mkfs.exfat -c $CLUSTER -s 512 -L XG5 "$image" > /dev/null

# Mount and copy
mnt=$(mktemp -d)
finish() {
  mountpoint -q "$mnt" && umount "$mnt" 2>/dev/null || true
  rmdir "$mnt" 2>/dev/null || true
}
trap finish EXIT
mount -o loop -t exfat "$image" "$mnt"
cp -a "$src/." "$mnt/"
umount "$mnt"
mount -o loop,ro -t exfat "$image" "$mnt"
diff -r "$src" "$mnt" > /dev/null || { echo "image differs from $src" >&2; exit 1; }
umount "$mnt"
echo "$image: $files files, ${mib} MiB"
