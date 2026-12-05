#!/bin/sh
# Run ANY XG5 build:
#   ./launch.sh              -> menu of builds in 04_Releases/builds, pick a number
#   ./launch.sh <package>    -> .zip, .exfat image, or unpacked folder
#
# Reads the version stamped inside the package's eboot, converts it (skipped
# when that exact build is already converted), and launches it. The run
# folder is named after the version, so what you launch is what the package
# says — no stale binary can be picked up.
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
BUILDS="/home/ravix/Claude/XG5 Project/04_Releases/builds"

if [ -z "$1" ]; then
  LIST=$(ls -t "$BUILDS"/XG5-PPSA07070-0.3.*.zip "$BUILDS"/XG5-PPSA07070-0.3.*.exfat 2>/dev/null | grep -v -- "-source")
  [ -n "$LIST" ] || { echo "no builds found in $BUILDS"; exit 1; }
  printf '%s\n' "$LIST" | awk -F/ '{printf "  %d) %s\n", NR, $NF}'
  printf 'build number: '
  read -r N
  PKG=$(printf '%s\n' "$LIST" | sed -n "${N}p")
  [ -n "$PKG" ] || { echo "no such build number"; exit 1; }
else
  # Tolerate pasted paths: strip quotes everywhere, trim, and if the path
  # still does not exist, retry with just the filename inside the builds dir.
  PKG=$(printf %s "$1" | tr -d "'\"" | sed -e "s/^[ \t]*//" -e "s/[ \t]*\$//")
  if [ ! -e "$PKG" ]; then
    CAND="$BUILDS/$(basename "$PKG")"
    [ -e "$CAND" ] && PKG="$CAND"
  fi
fi
[ -e "$PKG" ] || { echo "package not found: $PKG"; exit 1; }

# The store's version is the bundle's own `var VERSION = "x.y.z"`. A plain 0.x.y search picked
# the engine's version (0.4.1) first and launched a stale converted build under that name.
app_version() {
  V=$(grep -aoE 'var VERSION = "[0-9]+\.[0-9]+\.[0-9]+"' | head -1 | grep -oE '[0-9]+\.[0-9]+\.[0-9]+' || true)
  [ -n "$V" ] || V=$(grep -aoE "0\.[0-9]{1,2}\.[0-9]{1,2}\b" | head -1 || true)
  printf '%s' "$V"
}
MOUNTED=""
cleanup() { [ -z "$MOUNTED" ] && return 0; sudo umount "$MOUNTED" 2>/dev/null || true; rmdir "$MOUNTED" 2>/dev/null || true; }

case "$PKG" in
  *.exfat)
    MOUNTED=$(mktemp -d)
    sudo mount -o loop,ro "$PKG" "$MOUNTED"
    E=""
    V=$(app_version < "$MOUNTED/eboot.bin")
    ;;
  *.zip)
    # Zip layouts vary between releases: some wrap files in PPSA07070/, some
    # put them at the root. Find the eboot member either way.
    E=$(unzip -Z1 "$PKG" | grep -E "^PPSA07070/eboot\.bin$" | head -1)
    [ -n "$E" ] || E=$(unzip -Z1 "$PKG" | grep -E "(^|/)eboot\.bin$" | head -1)
    V=$(unzip -p "$PKG" "$E" | app_version)
    ;;
  *)
    E=""
    V=$(app_version < "$PKG/eboot.bin")
    ;;
esac
[ -n "$V" ] || { cleanup; echo "could not read a version stamp from $PKG"; exit 1; }

# Fingerprint the source so rebuilding the SAME version number also
# re-converts (the baked binary must track the package, not its label).
case "$PKG" in
  *.exfat) SRCID=$(stat -c "%s-%Y" "$MOUNTED/eboot.bin") ;;
  *.zip)   SRCID=$(unzip -l "$PKG" | grep -F " $E" | head -1 | awk '{print $1"-"$2"-"$3}') ;;
  *)       SRCID=$(stat -c "%s-%Y" "$PKG/eboot.bin") ;;
esac

NAME="v$V"
if [ -f "$HERE/runs/$NAME/app.elf" ] && [ "$(cat "$HERE/runs/$NAME/.source-id" 2>/dev/null)" = "$SRCID" ]; then
  BAKED=$(app_version < "$HERE/runs/$NAME/app.elf")
else
  BAKED=""
fi

if [ "$BAKED" = "$V" ]; then
  echo "already converted: $NAME"
else
  echo "converting $(basename "$PKG") -> $NAME"
  "$HERE/convert.sh" "${MOUNTED:-$PKG}" "$NAME"
  printf '%s' "$SRCID" > "$HERE/runs/$NAME/.source-id"
  BAKED=$(app_version < "$HERE/runs/$NAME/app.elf")
  [ "$BAKED" = "$V" ] || echo "WARNING: converted binary stamps $BAKED, package says $V"
fi

cleanup
echo "launching XG5 v$V"
exec "$HERE/runs/$NAME/start.sh"
