#!/usr/bin/env python3
"""Emits the static catalog GitHub Pages serves to the app.

Layout under the output dir (REMOTE_BASE):
  games.json                     the game list the app replaces the bundled one with
  features.json                  the feature chips
  data/releases/<id>.json        a game's downloadable releases
  data/pages/<id>.json           a game's page text and screenshots

Sources are the app's generated catalog (data/catalog.js) and its per-game
files, so what ships remotely is exactly what the build validated.
"""
import json
import re
import shutil
from pathlib import Path

NATIVE = Path(__file__).resolve().parent.parent
DATA = NATIVE / "data"
ROOT = Path(__file__).resolve().parents[3]  # the XG5 Project folder
OUT = ROOT / "03_Catalog" / "xg5-catalog"


def read_catalog_exports(source: str) -> dict:
    exports = {}
    for name in ("games", "twins", "features"):
        match = re.search(rf"export const {name} = (\[.*?\]);\s*(?=export const|\Z)", source, re.S)
        exports[name] = json.loads(match.group(1)) if match else []
    return exports


def main() -> None:
    catalog = read_catalog_exports((DATA / "catalog.js").read_text(encoding="utf-8"))
    games = catalog["games"]
    if not games:
        # data/catalog.js is the placeholder after a cleanup: the previous site's games.json is the
        # last known real list, so a rerender updates the per-game files without losing it.
        saved = OUT / "games.json"
        if saved.is_file():
            games = json.loads(saved.read_text(encoding="utf-8"))
        if not games:
            raise SystemExit("catalog.js has no games; run scripts/build-xg5-catalog.py first")
    features = catalog["features"] or [
        "Single-player", "Online multiplayer", "Co-op", "Cross-play",
        "DualSense features", "Cloud saves",
    ]

    # OUT is a git checkout: clear only what this script generates, never .git.
    for generated in (OUT / "games.json", OUT / "features.json", OUT / "data"):
        if generated.is_dir():
            shutil.rmtree(generated)
        elif generated.exists():
            generated.unlink()
    (OUT / "data" / "releases").mkdir(parents=True)
    (OUT / "data" / "pages").mkdir(parents=True)

    (OUT / "games.json").write_text(json.dumps(games, ensure_ascii=False), encoding="utf-8")
    (OUT / "features.json").write_text(json.dumps(features, ensure_ascii=False), encoding="utf-8")

    for name, games_in in (("releases", games), ("pages", games)):
        missing = []
        for game in games_in:
            src = DATA / name / f"{game['id']}.json"
            if not src.is_file():
                missing.append(game["id"])
                continue
            shutil.copy2(src, OUT / "data" / name / src.name)
        if missing:
            raise SystemExit(f"missing {name} for: {', '.join(missing[:5])} ({len(missing)} total)")

    print(f"site: {OUT}")
    print(f"  games.json: {len(games)} games")
    print(f"  features.json: {len(features)} features")
    print(f"  data/releases: {len(list((OUT / 'data/releases').iterdir()))} files")
    print(f"  data/pages: {len(list((OUT / 'data/pages').iterdir()))} files")


if __name__ == "__main__":
    main()
