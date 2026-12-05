# Run any XG5 / Overdrive build on Linux (AnyPS5)

No emulator. AnyPS5 (v0.1.3) relinks the PS5 `eboot.bin` into a normal Linux
program. Everything is set up already. For each new version you need two
commands.

## Every new version — one command

```
cd "/home/ravix/Claude/XG5 Project/01_Tools/anyps5"
./launch.sh
```

A menu lists every build in `04_Releases/builds/` (zips and exfat images,
newest first) — type its number and it launches. `launch.sh` reads the version
stamped inside the package, converts it if that exact build isn't converted
yet (or was rebuilt — the source fingerprint changes), and launches it. Run
folders are named after their version (`runs/v0.3.18/`), so what you launch is
always what the package says.

It also accepts a package directly: `./launch.sh <zip|.exfat|folder>` —
quote-wrapping and stray spaces in a pasted path are repaired automatically.

You can also launch an already-converted version directly:
`./runs/v0.3.12/start.sh`.

That's it. Each version gets its own folder in `runs/<name>/` (~90 MB; the
system libraries are shared, only `run/libs` holds the real copies).

## Fake storage (so the store never says "no space")

The app reads real host free space and blocks downloads bigger than it. To
keep the show running, each run's `data/` and `download0/` are symlinks into
`/mnt/xg5-store` — a **2 TB sparse disk image** (`fakedisk.img` beside this
file) that reports ~1.9 TB free to the app. It is entered in `/etc/fstab`
(nofail), so it auto-mounts at boot; `start.sh` and `convert.sh` also mount it
if it isn't up. The image only occupies real space as data is written.

**The number is cosmetic**: real disk (check `df -h /`) still bounds actual
downloads. A 50 GB download with 5 GB real free will fail at write time with
a real error, no matter what the store displays. Convert.sh keeps per-name
state on the fake disk (`/mnt/xg5-store/<name>/`), so settings, wishlist and
the download queue survive re-converting the same name.

To resize later: `sudo umount /mnt/xg5-store`, `truncate -s 4T fakedisk.img`,
`sudo resize2fs fakedisk.img`, `sudo mount /mnt/xg5-store`.

**The data roots must be bind mounts, never symlinks**: the download engine
opens the storage root with `O_NOFOLLOW`, so a symlinked `data/` fails every
download with "Drive disconnected". `convert.sh` sets bind mounts up and
`start.sh` re-establishes them after a reboot.

## The version you see is baked into app.elf

The app's version string (the `v0.3.x` in the header) is compiled into
`runs/<name>/app.elf` at conversion time. Files under `app0/`, the package's
`eboot.bin`, and any cache are irrelevant to it. So:

- **Re-run `./convert.sh` after every rebuild of the dist package.** Swapping
  files into an existing run folder, or re-launching an old `start.sh`, keeps
  showing the old version — the binary is the leftover, not the package.
- `convert.sh` wipes its target folder first, so converting the same name
  again is always clean.
- Check what a folder will show without launching it:

```
strings runs/<name>/app.elf | grep -oE "0\.3\.[0-9]+" | sort -u
```

## What convert.sh does (so you can debug later)

1. Unwraps the fSELF `eboot.bin` (`unwrap_self.py`).
2. Relinks with `--skip-sce-module` — **required**: the app's bundled
   `sce_module/libc.prx` silently breaks AnyPS5's heap (every malloc returns
   NULL) — and `--to-intel` (this Intel CPU lacks Zen 2 instructions).
3. Shares `run/libs/` (system PRX libraries from AnyPS5 v0.1.3 release).
4. Sets `flexibleMemorySize: 1.5 GiB` in the run's copy of `param.json`
   (the console default 448 MiB chokes the UI engine).
5. Puts the HTTPS CA bundle at `system/common/cert/CA_LIST.cer` (the engine
   checks that exact path; without it networking fails).
6. Writes `start.sh` (X11 + NVIDIA setup, see below).

## The two machine-specific fixes baked in

- **GPU**: `libSceAgcDriver.prx` in `run/libs/` is patched so the GeForce 920M
  works (its final driver, 470, predates the `VK_EXT_depth_clip_control`
  extension AnyPS5 requires). Original binary: `libSceAgcDriver.prx.orig`.
  Re-apply after any library refresh with `./patch-agcdriver.sh`.
  The Haswell iGPU can never work (no 8-bit storage / buffer-device-address
  in hardware); llvmpipe is the fallback.
- **X11**: NVIDIA's 470 driver has no Wayland Vulkan support, and the iGPU
  fails swapchain creation on Wayland. `start.sh` forces
  `SDL_VIDEODRIVER=x11` (XWayland) — don't run `app.elf` without it.

## Controls

Keyboard acts as the controller: arrows = d-pad, Enter/Space = Cross,
right-click = R2, left-click = Square, mouse wheel = up/down. F11 fullscreen,
F10 performance overlay. A real PS4/PS5 controller works via SDL.

## Troubleshooting

| Symptom | Fix |
|---|---|
| 3–5 fps | NVIDIA not picked. `nvidia-smi` should list the 920M. Fallback: `ANYPS5_GPU=llvmpipe ./runs/<name>/start.sh` |
| `no usable device whose name contains …` | Same as above; device names print in the error |
| `networking cannot read the system certificate store` | `convert.sh` writes the CA file — reconvert, don't hand-copy app0 |
| App dies with `std::runtime_error` naming a Vulkan feature | A GPU lost a capability fight; try `ANYPS5_GPU=llvmpipe` |
| `Illegal instruction` | Someone relinked without `--to-intel` |
| Helper ELFs (`lapy.elf`, `rar-extract.elf`) missing | Expected: they contain raw syscalls the relinker refuses; the app tolerates it |
| Old builds (PPSA99058) exit with a JS TypeError | Their own bug against today's catalog, not a porting issue |

## Updating AnyPS5 itself

New release: download its `relinker` + `prx-linux-<ver>.tar.gz`, replace
`relinker` and `run/libs/*`, then `./patch-agcdriver.sh`. If the patch script
aborts (binary layout changed), don't force it — use
`ANYPS5_GPU=llvmpipe` instead, or re-derive the offset. The bundled-libc heap
bug and `--to-intel` need may also change between releases.

Files stay local; nothing here talks to Sony. Only convert titles you have
the rights to.
