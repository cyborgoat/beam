# macOS DMG background

Tauri wraps Beam in a Finder window when users open the `.dmg`. This folder holds the custom background for that window.

| File | Role |
| --- | --- |
| `background.png` | 660×400 image referenced by `bundle.macOS.dmg.background` in `tauri.conf.json` |
| `render-background.py` | Regenerates `background.png` from Beam’s dark theme tokens |

Icon centers must stay aligned with `appPosition` / `applicationFolderPosition` in `tauri.conf.json` (defaults: app at `(180, 170)`, Applications at `(480, 170)`). The background includes a short Gatekeeper tip for unsigned builds; keep that copy consistent with [docs/faq.md](../../docs/faq.md).

```sh
python3 src-tauri/dmg/render-background.py
```

Requires [Pillow](https://pypi.org/project/Pillow/). Pixel size must match `windowSize` (Tauri currently crops larger images).
