# macOS DMG background

Tauri wraps Beam in a Finder window when users open the `.dmg`. This folder holds the custom background for that window.

| File | Role |
| --- | --- |
| `background.tiff` | Multi-resolution (1×+2×) image referenced by `bundle.macOS.dmg.background` in `tauri.conf.json` — sharp on Retina |
| `background.png` | 660×436 @ 72 DPI (1× source) |
| `background@2x.png` | 1320×872 @ 144 DPI (2× source) |
| `render-background.py` | Regenerates the PNGs and TIFF from Beam’s **light** theme tokens |

The background is light on purpose so Finder’s dark icon labels (“Beam”, “Applications”) stay readable. It pairs a drag prompt (with tactile `⌥` + `Space` shortcut keycaps), an elevated stage card with a kinetic drag trail and dashed drop zone around Applications, and a structured Gatekeeper callout card at the bottom. Icon centers must stay aligned with `appPosition` / `applicationFolderPosition` in `tauri.conf.json` (app at `(180, 158)`, Applications at `(480, 158)`), keeping the band under those icons clear for Finder’s labels.

Note that `bundle.macOS.dmg.windowSize` (`660×436`) sets Finder’s outer window bounds, which include Finder’s ~28–32pt title bar. The background image is anchored at `(0, 0)` of the inner content view (~`660×404` visible), so foreground cards must finish by `y ≈ 366` to keep generous bottom margin without clipping. Keep Gatekeeper copy consistent with [the download instructions](../../README.md#download).

```sh
python3 src-tauri/dmg/render-background.py
```

Requires [Pillow](https://pypi.org/project/Pillow/). On macOS, `tiffutil` (Xcode Command Line Tools) builds the Retina TIFF. Logical size must match `windowSize` (660×436); do not point Tauri at the 2× PNG alone — it will crop.
