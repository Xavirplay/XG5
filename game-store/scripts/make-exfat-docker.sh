#!/bin/bash
# Packs an app folder into an exFAT image ShadowMountPlus mounts: content at image
# root, 64 KiB clusters, 512-byte sectors (SMP refuses other geometries).
# Runs inside a docker container with LOOP + mounting (host docker socket is
# user-writable; the host user cannot losetup/mount).
#   make-exfat-docker.sh <src dir> <image path>
set -euo pipefail

src=$(readlink -f "$1")
image=$(readlink -f "$2")
[[ -d $src ]] || { echo "not a dir: $src" >&2; exit 2; }
CLUSTER=65536

files=$(find "$src" -type f | wc -l | tr -d ' ')
dirs=$(find "$src" -type d | wc -l | tr -d ' ')
data=$(find "$src" -type f -exec stat -c %s {} + | awk -v c=$CLUSTER '{b += int(($1 + c - 1) / c) * c} END {print b + 0}')
mib=$(( (data + (files + dirs) * CLUSTER) * 5 / 4 / 1048576 + 64 ))

# Stays out of the app dir, so it never rides along into an image.
image=$(readlink -f "$image")
[[ $image != $src/* ]] || { echo "image must not live inside the app dir" >&2; exit 2; }
echo "Packing $files files, $dirs dirs into ${mib} MiB $image"

rm -f "$image"
mkdir -p "$(dirname "$image")"
truncate -s ${mib}M "$image"
/sbin/mkfs.exfat -c $CLUSTER -s 512 -L XG5 "$image" > /dev/null

mnt=$(mktemp -d)
mount -o loop -t exfat "$image" "$mnt"
cp -r "$src/." "$mnt/"
sync
umount "$mnt"
mount -o loop,ro -t exfat "$image" "$mnt"
diff -r "$src" "$mnt" > /dev/null || { echo "the image differs from $src" >&2; diff -rq "$src" "$mnt" | head -5 >&2; exit 1; }
copied=$(find "$mnt" -type f | wc -l | tr -d ' ')
(( copied == files )) || { echo "the image holds $copied files, $src $files" >&2; exit 1; }
umount "$mnt"
rmdir "$mnt"
chmod 777 "$image"
echo "$image: $files files, ${mib} MiB"
