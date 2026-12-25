"""Exercise the packaged application on a fresh hosted runner only."""
import argparse
import hashlib
import json
import os
import platform
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import time
from zipfile import ZipFile


def check(condition, message):
    if not condition:
        raise RuntimeError(message)


def install(archive, target, folder):
    if sys.platform == "win32":
        check(target == "windows-x64", "Unexpected target")
        location = folder / "Beam"
        subprocess.run([archive, "/S", f"/D={location}"], check=True, timeout=120)
        exe = location / "beam.exe"
        with exe.open("rb") as binary:
            binary.seek(0x3C)
            binary.seek(int.from_bytes(binary.read(4), "little"))
            check(binary.read(6) == b"PE\0\0\x64\x86", "Expected an x64 PE executable")
        return exe, location / "resources/plugins"

    mount = folder / "volume"
    # macOS temporary paths can begin with /var, a symlink that Tauri rejects
    # when resolving resources. Launch from a real Applications directory.
    app = Path.home().resolve() / "Applications/Beam.app"
    app.parent.mkdir(exist_ok=True)
    check(not app.exists(), "Refusing to overwrite an installed Beam")
    subprocess.run(["hdiutil", "attach", "-readonly", "-nobrowse", "-mountpoint", mount, archive], check=True)
    try:
        subprocess.run(["ditto", mount / "Beam.app", app], check=True)
    finally:
        subprocess.run(["hdiutil", "detach", mount], check=True)
    exe = app / "Contents/MacOS/beam"
    arch = {"macos-arm64": "arm64", "macos-x64": "x86_64"}[target]
    subprocess.run(["lipo", exe, "-verify_arch", arch], check=True)
    return exe, app / "Contents/Resources/resources/plugins"


def inspect(resources):
    ai = resources / "ai-chat"
    check((ai / json.loads((ai / "manifest.json").read_bytes())["entry"]).stat().st_size, "Missing Beam AI")
    pins = json.loads(Path("default-plugins.lock.json").read_bytes())
    check({p.stem for p in resources.glob("*.beam-plugin")} == {p["id"] for p in pins}, "Unexpected defaults")
    workers = {}
    for pin in pins:
        name = pin["id"]
        package = resources / (name + ".beam-plugin")
        check(hashlib.sha256(package.read_bytes()).hexdigest() == pin["sha256"], f"Invalid archive for {name}")
        with ZipFile(package) as archive:
            manifest = json.loads(archive.read("manifest.json"))
            check(manifest["id"] == name and manifest["version"] == pin["version"], f"Invalid manifest for {name}")
            workers[name] = (manifest, hashlib.sha256(archive.read(manifest["entry"])).hexdigest())
    return workers


def snapshot(profile, workers):
    db = profile / "beam.sqlite"
    connection = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)
    try:
        installs = set(connection.execute("SELECT id, version, source FROM plugin_installs"))
        grants = dict(connection.execute("SELECT plugin, digest FROM plugin_search_access"))
    finally:
        connection.close()
    expected = {(name, m["version"], "release") for name, (m, _) in workers.items()}
    check(installs == expected, f"Unexpected install records {installs}")
    expected_grants = {name: digest for name, (m, digest) in workers.items() if "search:live" in m.get("permissions", [])}
    check(grants == expected_grants, "Live search grants differ from release workers")
    for name, (manifest, digest) in workers.items():
        worker = profile / "plugins" / name / manifest["entry"]
        check(hashlib.sha256(worker.read_bytes()).hexdigest() == digest, f"Installed worker differs for {name}")


def launch(exe, profile, workers):
    process = subprocess.Popen([exe])
    try:
        deadline = time.monotonic() + 60
        time.sleep(4)
        while True:
            check(process.poll() is None, f"Beam exited with {process.returncode}")
            try:
                snapshot(profile, workers)
                return
            except (OSError, sqlite3.Error, RuntimeError):
                if time.monotonic() >= deadline:
                    raise
                time.sleep(1)
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=15)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("archive", type=Path)
    parser.add_argument("target", choices=["macos-arm64", "macos-x64", "windows-x64"])
    args = parser.parse_args()
    check(os.getenv("GITHUB_ACTIONS") == "true" and os.getenv("BEAM_RUNNER") == "github-hosted",
          "Installer checks require a disposable GitHub-hosted runner")
    parent = Path(os.environ["APPDATA"]) if sys.platform == "win32" else Path.home() / "Library/Application Support"
    profile = parent / "com.x21labs.beam"
    check(not profile.exists(), "Refusing to use an existing Beam profile")
    with tempfile.TemporaryDirectory() as folder:
        exe, resources = install(args.archive.resolve(), args.target, Path(folder).resolve())
        workers = inspect(resources)
        print(f"Verified {args.target} architecture and {len(workers)} pinned packages")
        # The Intel runner also cross-builds the Apple silicon DMG.
        if args.target != "macos-arm64" or platform.machine() == "arm64":
            launch(exe, profile, workers)
            time.sleep(3)
            launch(exe, profile, workers)
            print("Verified first launch and restart")


if __name__ == "__main__":
    main()
