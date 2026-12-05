#!/bin/sh
# Convert any XG5/Overdrive PS5 package (dist/PPSAxxxxxx dir or .zip) into a
# runnable Linux folder via AnyPS5. Usage: ./convert.sh <package> <name>
#
# Handles the machine-specific quirks found for this host:
#  - fSELF unwrap of eboot.bin
#  - --skip-sce-module: the bundled libc.prx breaks AnyPS5's application heap
#  - --to-intel: rewrite Zen 2-only instructions for this Intel CPU
#  - libs/ shared with run/ (already carries the depth-clip patch for the 920M)
#  - param.json flexibleMemorySize for a 1 GiB app heap
#  - /system CA bundle so the app's HTTPS works
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
PKG="$1"; NAME="$2"
[ -z "$PKG" ] || [ -z "$NAME" ] && { echo "usage: $0 <package-dir-or-zip> <name>"; exit 1; }

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
case "$PKG" in
  *.zip) unzip -q "$PKG" -d "$TMP/pkg"; PKG=$(dirname "$(find "$TMP/pkg" -name eboot.bin | head -1)") ;;
esac
[ -f "$PKG/eboot.bin" ] || { echo "no eboot.bin in $PKG"; exit 1; }

OUT="$HERE/runs/$NAME"
# Unmount stale bind mounts before wiping the folder.
sudo umount "$OUT/data" 2>/dev/null || true
sudo umount "$OUT/download0" 2>/dev/null || true
rm -rf "$OUT"; mkdir -p "$OUT/app0" "$OUT/system/common/cert" "$OUT/data" "$OUT/download0"

# Fake storage: the app's data roots are bind mounts from the 2 TB sparse
# disk (fakedisk.img, auto-mounted from fstab), so the store shows ample free
# space. Bind mounts (not symlinks): the engine's path resolver and stat
# checks need real directories. Real free space still bounds downloads.
MNT=/mnt/xg5-store
mountpoint -q "$MNT" 2>/dev/null || sudo mount "$MNT"
mkdir -p "$MNT/$NAME/data" "$MNT/$NAME/download0"
sudo mount --bind "$MNT/$NAME/data" "$OUT/data"
sudo mount --bind "$MNT/$NAME/download0" "$OUT/download0"

# App payload (everything except the bundled sce_module, which breaks the heap)
for f in "$PKG"/*; do
  b=$(basename "$f")
  [ "$b" = "sce_module" ] && continue
  cp -r "$f" "$OUT/app0/"
done

# Unwrap the fSELF and relink. Helper executables are skipped: they contain raw
# syscall stubs the relinker refuses; the app tolerates their absence.
python3 "$HERE/unwrap_self.py" "$PKG/eboot.bin" "$TMP/input.elf" >/dev/null
"$HERE/relinker" --skip-sce-module --to-intel "$TMP/input.elf" "$OUT/app.elf" | tail -1

# Shared system libraries (run/libs is the patched canonical copy)
ln -s ../../run/libs "$OUT/libs"

# App-tunable memory: 1.5 GiB flexible pool -> 1 GiB app heap
python3 - "$OUT/app0/sce_sys/param.json" <<'EOF'
import json, sys
p = sys.argv[1]
d = json.load(open(p))
d.setdefault('kernel', {})['flexibleMemorySize'] = 1610612736
json.dump(d, open(p, 'w'), indent=1)
EOF

# HTTPS trust store at the path the engine checks
cp /etc/ssl/certs/ca-certificates.crt "$OUT/system/common/cert/CA_LIST.cer"

cat > "$OUT/start.sh" <<EOF
#!/bin/sh
cd "\$(dirname "\$0")"
OUT="\$PWD"
mountpoint -q /mnt/xg5-store 2>/dev/null || sudo mount /mnt/xg5-store 2>/dev/null || true
mountpoint -q "\$OUT/data" 2>/dev/null || sudo mount --bind /mnt/xg5-store/$NAME/data "\$OUT/data" 2>/dev/null || true
mountpoint -q "\$OUT/download0" 2>/dev/null || sudo mount --bind /mnt/xg5-store/$NAME/download0 "\$OUT/download0" 2>/dev/null || true
unset VK_ICD_FILENAMES
export SDL_VIDEODRIVER=x11
export DISPLAY="\${DISPLAY:-:0}"
exec ./app.elf "\$@"
EOF
chmod +x "$OUT/start.sh"
echo "ready: $OUT/start.sh"
