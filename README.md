<p align="center">
 <img width="700" height="700" alt="l" src="https://github.com/user-attachments/assets/41458dad-f0a6-4ff2-b9e8-dcfd80ccee23" />

</p>

<h1 align="center">XG5</h1>

<p align="center">
  <a href="https://t.me/XG5store">
    <img alt="Telegram — @XG5store" src="https://img.shields.io/badge/Telegram-Join%20XG5-26A5E4?style=for-the-badge&logo=telegram&logoColor=white">
  </a>
  <a href="https://x.com/Xavirplay">
    <img alt="Follow XG5 on X — @Xavirplay" src="https://img.shields.io/badge/Follow%20on-X-000000?style=for-the-badge&logo=x&logoColor=white">
  </a>
</p>

A Persian game store for PS5 consoles, built as homebrew in the style of the console's own
store. Browsing, search, game pages, downloads, extraction and installation all run on the console.

XG5 is built with an open homebrew
framework: React/JSX on QuickJS, a C++ native host and a software renderer, packaged with the
open-source ps5-payload SDK. It does not use Unity, Unreal or Sony's licensed SDK.

## Contents

| folder | what it is |
|---|---|
| `game-store/` | the app: `native/` JSX/JS, `scripts/build.sh` and the exFAT makers |
| `ps5-react/` | the engine: runtime, native host, bundler, tests and docs |
| `anyps5/` | the desktop harness used to run a built exFAT image while developing |

Catalogue data and cover art are not part of this repository. The app reads a catalogue the owner
installs on the console (an `XG5` folder on Homebrew); `game-store/native/data/sample` is a small
fictional catalogue for development and tests.

## Build

Requirements: Linux x86_64, bash, git, node ≥18, python3, zip, sudo (the image step mounts a loop
device), network on the first run, and **LLVM/clang 18** (19 produces a binary that crashes on the
console). The engine fetches its pinned PS5 payload SDK and native ports from
`ps5-react/dependencies.lock.json`; point `PS5_PAYLOAD_SDK` at a space-free directory if you keep
one yourself.

```sh
PS5_LLVM=$HOME/.local/llvm18/bin \
PS5_REACT_DIR="$PWD/ps5-react" \
./game-store/scripts/build.sh
```

Outputs land in `04_Releases/builds` beside this repository: the app title folder, an exFAT image
and its zip. The script runs the app tests first and stops on a failure.

## Test

```sh
node --test $(find game-store/native -name '*.test.mjs')
node --test $(find ps5-react/runtime ps5-react/tools -name '*.test.mjs')
```

`npm test` inside `ps5-react` also builds the macOS-only desktop preview and fails on Linux; use
the node commands above there.

## Run

On a console, install the built title from Homebrew. On a desktop, `anyps5/launch.sh` converts and
runs a built exFAT image over X11.

## Contributing

- Keep changes focused; match the style of the code you touch.
- Add or update a test for behaviour changes, and run both test commands above.
- The catalogue format and the console's install/extract paths are contracts: do not change them
  without an accompanying app change.
- Do not commit builds, downloaded dependencies, catalogue data or credentials.
- Report what you changed, what you tested, and what you could not test on real hardware. Only a
  jPS5 counts as hardware validation.

## Licence and attribution

The app and engine are licensed under **GPL-3.0-or-later** with the additional attribution term in
`LICENSE-ATTRIBUTION`; see `game-store/LICENSE`, `ps5-react/LICENSE` and `ps5-react/NOTICE` for the
third-party notices.

