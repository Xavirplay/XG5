#!/usr/bin/env python3
"""Pre-fetch ps5-react dependencies into .deps so the build works offline-ish."""
import json, subprocess, sys, zipfile, tarfile, urllib.request, hashlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DEPS = ROOT / ".deps"
LOCK = json.loads((ROOT / "dependencies.lock.json").read_text())

def sha(path):
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()

def fetch(url, path, expected):
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists() and sha(path) == expected:
        print(f"  ok (cached) {path.name}")
        return path
    print(f"  downloading {path.name}")
    tmp = path.with_suffix(path.suffix + ".download")
    with urllib.request.urlopen(url, timeout=180) as src, open(tmp, "wb") as out:
        while chunk := src.read(1024 * 1024):
            out.write(chunk)
    if sha(tmp) != expected:
        raise RuntimeError(f"checksum mismatch: {path}")
    tmp.replace(path)
    return path

def checkout(path, url, revision, patches=()):
    if path.exists():
        actual = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=path, text=True).strip()
        if actual == revision:
            print(f"  ok (cached) {path.name}@{revision[:8]}")
            return path
        print(f"  exists at wrong revision {actual[:8]}, re-cloning")
        import shutil; shutil.rmtree(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "clone", "--quiet", url, path], check=True)
    if subprocess.run(["git", "cat-file", "-e", revision + "^{commit}"], cwd=path, capture_output=True).returncode:
        subprocess.run(["git", "fetch", "--quiet", "origin", revision], cwd=path, check=True)
    subprocess.run(["git", "checkout", "--quiet", "--detach", revision], cwd=path, check=True)
    for patch in patches:
        subprocess.run(["git", "apply", "--intent-to-add", str(ROOT / patch)], cwd=path, check=True)
    print(f"  checked out {path.name}@{revision[:8]}")
    return path

def dependency(name):
    item = LOCK[name]
    return checkout(DEPS / name, item["url"], item["revision"], item.get("patches", ()))

print("== git dependencies ==")
for name in ("platform", "embeddedReact", "quickjsSource", "filesystemHelperClient", "filesystemHelper"):
    dependency(name)

print("\n== SDK ==")
sdk = LOCK["sdk"]
sdk_dir = DEPS / "sdk" / "ps5-payload-sdk"
if not (sdk_dir / "bin/prospero-lld").exists():
    z = fetch(sdk["url"], DEPS / "sdk.zip", sdk["sha256"])
    sdk_dir.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(z) as archive:
        archive.extractall(DEPS / "sdk")
    for path in (sdk_dir / "bin").iterdir():
        path.chmod(path.stat().st_mode | 0o111)
    print(f"  extracted to {sdk_dir}")
else:
    print("  ok (cached)")

print("\n== ps5-opengl ==")
gl = LOCK["ps5OpenGL"]
archive = fetch("https://github.com/blackbearreloaded/ps5-opengl/releases/download/v1.0.0/ps5-opengl-sdk-1.0.0.tar.gz",
                DEPS / "ps5-opengl-sdk-1.0.0.tar.gz", gl["sha256"])
gl_dir = DEPS / "ps5-opengl-sdk-1.0.0" / "sdk"
if not gl_dir.exists():
    with tarfile.open(archive) as pkg:
        members = [m for m in pkg.getmembers() if "/sdk/" in m.name or m.name.endswith(("LICENSE", "THIRD_PARTY_NOTICES.md"))]
        pkg.extractall(DEPS, members=members, filter="data")
    print(f"  extracted to {gl_dir}")
else:
    print("  ok (cached)")

print("\n== stb_image ==")
stb = LOCK["stbImage"]
fetch(stb["url"], DEPS / "stbImage" / "stb_image.h", stb["sha256"])

print("\nDone.")
