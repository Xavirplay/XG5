#!/usr/bin/env python3
# Copyright (C) 2026 half144 and PS5 React contributors
# SPDX-License-Identifier: GPL-3.0-or-later
# Additional attribution term: see LICENSE-ATTRIBUTION.
"""Draws the XG5 home-screen background and launch splash into native/sce_sys.

The 512 icon (icon0.png) is the XG5 logo and is kept as-is; only the two
full-screen images are generated: a plain black canvas (the system splash and
the background), so the app opens directly into its own first frame with no
brand art.
"""
from pathlib import Path

from PIL import Image

NATIVE = Path(__file__).resolve().parent.parent
out = NATIVE / "sce_sys"
out.mkdir(exist_ok=True)

# pic0: the home screen wallpaper behind the title's info; pic1: what the system
# shows until the app's first frame. Both plain black, matching the app's canvas.
Image.new("RGB", (1920, 1080), "#000000").save(out / "pic0.png")
Image.new("RGB", (1920, 1080), "#000000").save(out / "pic1.png")
