#!/bin/sh
# Re-apply the GeForce 920M depth-clip patch to libSceAgcDriver.prx.
# Needed once per AnyPS5 version: bypasses the VK_EXT_depth_clip_control
# requirement (driver 470, the last for the 920M, predates it).
# Offset 0x420956 is specific to AnyPS5 v0.1.3's binary.
# After a future AnyPS5 update: if this script aborts, skip the patch and run
# with ANYPS5_GPU=llvmpipe instead (slow, but works).
set -e
HERE=$(cd "$(dirname "$0")" && pwd)
F="$HERE/run/libs/libSceAgcDriver.prx"
[ -f "$F" ] || { echo "$F not found"; exit 1; }

python3 - "$F" <<'EOF'
import sys
p = sys.argv[1]
data = bytearray(open(p, 'rb').read())
off = 0x420956
orig = bytes.fromhex('410fb6bde0040000'.replace(' ',''))
patched = bytes([0x90]*8)
cur = bytes(data[off:off+8])
if cur == patched:
    print('already patched')
elif cur == orig:
    data[off:off+8] = patched
    open(p, 'wb').write(bytes(data))
    print('patched (original kept as libSceAgcDriver.prx.orig)')
else:
    print('ABORT: bytes at 0x420956 do not match AnyPS5 v0.1.3; binary changed.')
    sys.exit(1)
EOF
