"""Optional UI Automation check on a disposable Windows runner."""
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time

from pywinauto import Desktop
from pywinauto.keyboard import send_keys


def find(window, label):
    for _ in range(20):
        for element in window.descendants():
            if element.window_text().strip() == label:
                return element
        time.sleep(0.5)
    raise RuntimeError(f"Missing UI element {label}")


if os.getenv("BEAM_RUNNER") != "github-hosted" or os.getenv("GITHUB_ACTIONS") != "true":
    sys.exit("Requires a fresh GitHub-hosted runner")

profile = Path(os.environ["APPDATA"]) / "com.x21labs.beam"
if profile.exists():
    sys.exit("Refusing to use an existing profile")
fixture = Path("tests/fixtures/navigation")
destination = profile / "plugins/navigation-test"
(destination / "dist").mkdir(parents=True)
shutil.copy(fixture / "manifest.json", destination)
shutil.copy(fixture / "index.js", destination / "dist")
subprocess.run([sys.argv[1], "/S"], check=True, timeout=120)
process = subprocess.Popen([Path(os.environ["LOCALAPPDATA"]) / "Beam/beam.exe"])
try:
    desktop = Desktop(backend="uia")
    launcher = desktop.window(title="Beam")
    launcher.wait("visible", timeout=30)
    launcher.set_focus()
    find(launcher, "Skip").invoke()
    time.sleep(1)
    send_keys("^ainspect navigation", with_spaces=True)
    time.sleep(1)
    send_keys("{ENTER}")
    find(launcher, "Search fixtures")
    send_keys("{ENTER}")
    find(launcher, "Save fixture")
    send_keys("{ESC}")
    find(launcher, "Search fixtures")
    send_keys("{ESC}")
    find(launcher, "Search apps, files, folders, and commands")
    send_keys("beam settings", with_spaces=True)
    time.sleep(1)
    send_keys("{ENTER}")
    desktop.window(title="Beam Settings").wait("visible", timeout=20)
    print("Nested Escape, root exit and launcher focus verified")
finally:
    process.terminate()
    process.wait(timeout=15)
