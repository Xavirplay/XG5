#!/bin/sh
# Run the XG5 PS5 app natively on Linux via AnyPS5 (v0.1.3 runtime).
#
# libSceAgcDriver.prx here is patched (backup: libSceAgcDriver.prx.orig):
# the VK_EXT_depth_clip_control requirement is bypassed because the GeForce
# 920M's final driver (470) predates that extension. Depth clips 0..1 instead
# of -1..1; harmless for this 2D UI.
#
# X11 (XWayland) is required: the NVIDIA 470 driver has no Wayland Vulkan WSI,
# and the Haswell iGPU fails swapchain creation on Wayland too. AnyPS5 picks
# the discrete GeForce automatically. Fallback without the NVIDIA: pin
# ANYPS5_GPU=llvmpipe for slow but working software rendering.
cd "$(dirname "$0")/run" || exit 1
unset VK_ICD_FILENAMES
export SDL_VIDEODRIVER=x11
export DISPLAY="${DISPLAY:-:0}"
exec ./app.elf "$@"
