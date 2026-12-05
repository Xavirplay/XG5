#!/usr/bin/env bash
# Builds XG5 (PPSA07070) and its exFAT image on this machine, pinning the two things that break a
# plain build here: the SDK's prospero wrapper splits paths on spaces (this checkout lives under
# "XG5 Project"), and the local clang 18 loads its libraries from the bundled root.
# usage: scripts/build.sh
set -euo pipefail

APP=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
ENGINE=${PS5_REACT_DIR:-$(cd "$APP/../ps5-react" && pwd)}
BUILDS=$(cd "$APP/../.." && pwd)/04_Releases/builds
CATALOG=${OVERDRIVE_CATALOG_DIR:-$(cd "$APP/.." && pwd)/overdrive-catalog}
LLVM=${PS5_LLVM:-$HOME/.local/llvm18/bin}
SDK=${PS5_PAYLOAD_SDK:-$HOME/xg5-sdk}
VERSION=$(sed -n "s/.*VERSION = '\(.*\)'.*/\1/p" "$APP/native/version.js")
[[ -n $VERSION ]] || { echo "no VERSION in $APP/native/version.js" >&2; exit 1; }
# --llvm points at a bin directory; accept the install root too.
[[ -x $LLVM/clang ]] || LLVM=$LLVM/bin

[[ $SDK == *" "* ]] && { echo "PS5_PAYLOAD_SDK must not contain spaces: $SDK" >&2; exit 1; }
if [[ ! -x $SDK/bin/prospero-clang ]]; then
    echo "== SDK copy to $SDK"
    mkdir -p "$(dirname "$SDK")"
    cp -a "$ENGINE/.deps/sdk/ps5-payload-sdk" "$SDK"
fi
# The catalogue is only an output package input; the app itself builds without one.
[[ -d $CATALOG ]] && export OVERDRIVE_CATALOG_DIR=$CATALOG
mkdir -p "$BUILDS"

echo "== XG5 $VERSION: tests"
# An array, because this checkout's path has a space in it.
tests=()
while IFS= read -r test_file; do tests+=("$test_file"); done \
    < <(find "$APP/native" -name '*.test.mjs' -not -path '*/node_modules/*')
node --test "${tests[@]}" 2>&1 | tee /tmp/xg5-tests.log | grep -aE '^ℹ (tests|pass|fail)'
grep -aq '^ℹ fail 0' /tmp/xg5-tests.log || { echo "tests failed, see /tmp/xg5-tests.log" >&2; exit 1; }

# A configure keeps the SDK it was made with: a moved SDK needs a fresh one, or cmake refuses the
# compiler path and the build stops with a message that says nothing about this.
cache_dir="$ENGINE/.build/$(basename "$APP/native")/ps5/runtime"
if [[ -f $cache_dir/CMakeCache.txt ]] && ! grep -qF "CMAKE_C_COMPILER:STRING=$SDK/bin/prospero-clang" "$cache_dir/CMakeCache.txt"; then
    echo "== SDK moved: configuring the runtime again"
    rm -rf "$cache_dir"
fi

echo "== build"
(cd "$ENGINE" && LD_LIBRARY_PATH="$LLVM/../root/usr/lib/x86_64-linux-gnu${LD_LIBRARY_PATH:+:$LD_LIBRARY_PATH}" \
    PS5_LLVM="$LLVM" PS5_PAYLOAD_SDK="$SDK" npm run build -- --app-dir "$APP/native" | tail -3)

IMAGE="$BUILDS/XG5-PPSA07070-$VERSION.exfat"
echo "== image"
sudo "$APP/scripts/make-exfat.sh" "$ENGINE/dist/PPSA07070" "$IMAGE" XG5 64K
sudo chown "$(id -u):$(id -g)" "$IMAGE"
chmod 777 "$IMAGE"

echo "== zip"
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT
cp "$IMAGE" "$stage/XG5-PPSA07070-$VERSION.exfat"
(cd "$stage" && zip -q -9 XG5-PPSA07070.exfat.zip "XG5-PPSA07070-$VERSION.exfat")
cp "$stage/XG5-PPSA07070.exfat.zip" "$BUILDS/XG5-PPSA07070-$VERSION.exfat.zip"
# The name the in-app updater looks for among a release's assets, so it is the one to upload.
cp "$stage/XG5-PPSA07070.exfat.zip" "$BUILDS/XG5-PPSA07070.exfat.zip"

# The catalogue the app reads from Homebrew, and the image pack as its own download. They stay out
# of the app zip: the console's updater accepts an asset holding exactly one .exfat.
if [[ -f "$CATALOG/tools/make-xg5-package.mjs" ]]; then
  echo "== catalogue folder"
  node "$CATALOG/tools/make-xg5-package.mjs" --out "$stage/catalog"
  cp "$stage/catalog/XG5-Catalog.zip" "$BUILDS/XG5-Catalog.zip"
  [[ -f "$stage/catalog/XG5-Images.zip" ]] && cp "$stage/catalog/XG5-Images.zip" "$BUILDS/XG5-Images.zip"
else
  echo "== catalogue folder skipped (no catalogue checkout)"
fi

echo "== done: $VERSION"
sha256sum "$BUILDS/XG5-PPSA07070.exfat.zip" "$IMAGE" "$BUILDS/XG5-Catalog.zip"
echo "upload: XG5-PPSA07070.exfat.zip, XG5-Catalog.zip (and XG5-Images.zip), tag v$VERSION"
